import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { MAX_IMAGE_UPLOAD_TOTAL_BYTES } from '../../shared/upload-limits.js'
import type { BaseImage } from './feishu-base.js'
import { getSessionUser } from './feishu-auth.js'
import { getDataWorkspaceRoles, hasDataWorkspaceAccess } from './data-workspace-access.js'
import { listDataWorkspaceTablesWithNavOrder } from './data-workspace-nav-order.js'
import { parseDuplicateKeyFields } from '../../shared/data-workspace-duplicate.js'
import { parseReferenceColumnFilters } from './reference-filters.js'
import {
  applyReferenceRecordImages,
  parseReferenceImageInsertAt,
  parseReferenceImageKeep,
} from './reference-data-images.js'
import { fillReferenceDataRecords, MAX_REFERENCE_FILL } from './reference-data-fill.js'
import { MAX_REFERENCE_PASTE, pasteReferenceDataRecords } from './reference-data-paste.js'
import {
  listReferenceChangeLogs,
  parseReferenceChangeLogCursor,
  parseReferenceChangeLogPageSize,
  parseReferenceChangeLogRecordId,
} from './reference-data-change-log.js'
import { listPurchaserUsers } from './purchaser-users.js'
import {
  ReferenceDataError,
  createReferenceDataRecord,
  deleteReferenceDataRecord,
  getReferenceDataRecord,
  listReferenceDataRecords,
  listReferenceDataTables,
  listReferenceDuplicateIds,
  updateReferenceDataRecord,
} from './reference-data.js'

const uuidSchema = z.string().uuid()
const fieldsSchema = z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))
const createBodySchema = z.object({ fields: fieldsSchema })
const updateBodySchema = z.object({ fields: fieldsSchema, sourceVersion: z.number().int().nonnegative() })
const fillBodySchema = z.object({
  column: z.string().trim().min(1).max(80),
  value: z.union([z.string(), z.number(), z.boolean(), z.null()]),
  items: z.array(z.object({
    id: z.string().uuid(),
    sourceVersion: z.number().int().nonnegative(),
  })).min(1).max(MAX_REFERENCE_FILL),
})

function parseFillBody(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'reference_fill_invalid' as const }
  const raw = body as { items?: unknown; column?: unknown }
  if (!Array.isArray(raw.items)) return { error: 'reference_fill_empty' as const }
  if (raw.items.length === 0) return { error: 'reference_fill_empty' as const }
  if (raw.items.length > MAX_REFERENCE_FILL) return { error: 'reference_fill_too_many' as const }
  const parsed = fillBodySchema.safeParse(body)
  if (!parsed.success) {
    if (parsed.error.issues.some((issue) => issue.path[0] === 'column')) return { error: 'reference_fill_column_invalid' as const }
    return { error: 'reference_fill_invalid' as const }
  }
  return { data: parsed.data }
}

const pasteBodySchema = z.object({
  items: z.array(z.object({
    id: z.string().uuid(),
    sourceVersion: z.number().int().nonnegative(),
    fields: fieldsSchema,
  })).min(1).max(MAX_REFERENCE_PASTE),
})

function parsePasteBody(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'reference_paste_invalid' as const }
  const raw = body as { items?: unknown }
  if (!Array.isArray(raw.items) || raw.items.length === 0) return { error: 'reference_paste_empty' as const }
  if (raw.items.length > MAX_REFERENCE_PASTE) return { error: 'reference_paste_too_many' as const }
  const parsed = pasteBodySchema.safeParse(body)
  if (!parsed.success) return { error: 'reference_paste_invalid' as const }
  return { data: parsed.data }
}

function sendError(reply: { code: (status: number) => { send: (body: unknown) => unknown } }, error: unknown, requestId: string, fallback: string, fallbackStatus = 500) {
  if (error instanceof ReferenceDataError) return reply.code(error.statusCode).send({ error: error.code, requestId })
  if (error instanceof z.ZodError) return reply.code(400).send({ error: 'reference_fields_invalid', requestId })
  return reply.code(fallbackStatus).send({ error: fallback, requestId })
}

export async function registerReferenceDataRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  const requireAccess = async (request: Parameters<typeof getSessionUser>[0], reply: { code: (status: number) => { send: (body: unknown) => unknown } }) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) {
      reply.code(401).send({ error: 'unauthenticated' })
      return null
    }
    if (!pool) {
      reply.code(503).send({ error: 'database_not_configured' })
      return null
    }
    const roles = await getDataWorkspaceRoles(pool, session)
    if (!hasDataWorkspaceAccess(roles)) {
      reply.code(403).send({ error: 'data_workspace_forbidden' })
      return null
    }
    return { session, pool }
  }

  app.get('/api/data/purchasers', async (request, reply) => {
    const access = await requireAccess(request, reply)
    if (!access) return
    return { users: await listPurchaserUsers(access.pool) }
  })

  app.get('/api/data/tables', async (request, reply) => {
    const access = await requireAccess(request, reply)
    if (!access) return
    try {
      const tables = await listReferenceDataTables(access.pool)
      try {
        return { tables: await listDataWorkspaceTablesWithNavOrder(access.pool, tables) }
      } catch (error) {
        request.log.warn({ err: error }, 'Data workspace nav order read failed')
        return { tables }
      }
    } catch (error) {
      request.log.error({ err: error }, 'Reference data tables failed')
      return reply.code(500).send({ error: 'reference_list_unavailable', requestId: request.id })
    }
  })

  app.get<{ Params: { category: string }; Querystring: {
    page?: string
    pageSize?: string
    search?: string
    filterField?: string
    filterValue?: string
    columnFilters?: string
    sortField?: string
    sortDirection?: string
    groupField?: string
    syncStatus?: string
    duplicateKeyFields?: string
  } }>(
    '/api/data/tables/:category/records',
    async (request, reply) => {
      const access = await requireAccess(request, reply)
      if (!access) return
      const parsedColumnFilters = parseReferenceColumnFilters(request.query.columnFilters)
      if (request.query.columnFilters !== undefined && !parsedColumnFilters) {
        return reply.code(400).send({ error: 'invalid_reference_column_filters', requestId: request.id })
      }
      const parsedDuplicateKeys = parseDuplicateKeyFields(request.query.duplicateKeyFields)
      if (request.query.duplicateKeyFields !== undefined && parsedDuplicateKeys == null) {
        return reply.code(400).send({ error: 'invalid_duplicate_key_fields', requestId: request.id })
      }
      try {
        return await listReferenceDataRecords(access.pool, request.params.category, {
          page: Number(request.query.page ?? 1),
          pageSize: Number(request.query.pageSize ?? 50),
          search: request.query.search,
          filterField: request.query.filterField,
          filterValue: request.query.filterValue,
          columnFilters: parsedColumnFilters?.length ? parsedColumnFilters : undefined,
          sortField: request.query.sortField,
          sortDirection: request.query.sortDirection,
          groupField: request.query.groupField,
          syncStatus: request.query.syncStatus,
          duplicateKeyFields: parsedDuplicateKeys ?? [],
        })
      } catch (error) {
        request.log.error({ err: error, category: request.params.category }, 'Reference data list failed')
        return sendError(reply, error, request.id, 'reference_list_unavailable')
      }
    },
  )

  app.get<{ Params: { category: string }; Querystring: { duplicateKeyFields?: string } }>(
    '/api/data/tables/:category/duplicate-marks',
    async (request, reply) => {
      const access = await requireAccess(request, reply)
      if (!access) return
      const parsedDuplicateKeys = parseDuplicateKeyFields(request.query.duplicateKeyFields)
      if (request.query.duplicateKeyFields !== undefined && parsedDuplicateKeys == null) {
        return reply.code(400).send({ error: 'invalid_duplicate_key_fields', requestId: request.id })
      }
      try {
        return await listReferenceDuplicateIds(access.pool, request.params.category, parsedDuplicateKeys ?? [])
      } catch (error) {
        request.log.error({ err: error, category: request.params.category }, 'Reference duplicate marks failed')
        return sendError(reply, error, request.id, 'reference_list_unavailable')
      }
    },
  )

  app.get<{ Params: { category: string }; Querystring: {
    recordId?: string
    search?: string
    pageSize?: string
    afterCreatedAt?: string
    afterId?: string
  } }>(
    '/api/data/tables/:category/change-logs',
    async (request, reply) => {
      const access = await requireAccess(request, reply)
      if (!access) return
      const recordId = parseReferenceChangeLogRecordId(request.query.recordId)
      if ('error' in recordId) return reply.code(404).send({ error: recordId.error, requestId: request.id })
      const cursor = parseReferenceChangeLogCursor(request.query.afterCreatedAt, request.query.afterId)
      if ('error' in cursor) return reply.code(400).send({ error: cursor.error, requestId: request.id })
      try {
        return await listReferenceChangeLogs(access.pool, {
          category: request.params.category,
          recordId: recordId.recordId,
          search: request.query.search,
          pageSize: parseReferenceChangeLogPageSize(request.query.pageSize),
          afterCreatedAt: cursor.cursor?.afterCreatedAt,
          afterId: cursor.cursor?.afterId,
        })
      } catch (error) {
        request.log.error({ err: error, category: request.params.category }, 'Reference change logs failed')
        return sendError(reply, error, request.id, 'reference_change_log_unavailable')
      }
    },
  )

  app.get<{ Params: { category: string; id: string } }>('/api/data/tables/:category/records/:id', async (request, reply) => {
    const access = await requireAccess(request, reply)
    if (!access) return
    const id = uuidSchema.safeParse(request.params.id)
    if (!id.success) return reply.code(404).send({ error: 'reference_record_not_found', requestId: request.id })
    try {
      return await getReferenceDataRecord(access.pool, request.params.category, id.data)
    } catch (error) {
      request.log.error({ err: error, category: request.params.category, id: request.params.id }, 'Reference data record failed')
      return sendError(reply, error, request.id, 'reference_list_unavailable')
    }
  })

  app.post<{ Params: { category: string } }>('/api/data/tables/:category/records', async (request, reply) => {
    const access = await requireAccess(request, reply)
    if (!access) return
    const body = createBodySchema.safeParse(request.body)
    if (!body.success) return reply.code(400).send({ error: 'reference_fields_invalid', requestId: request.id })
    try {
      const record = await createReferenceDataRecord(access.pool, {
        category: request.params.category,
        fields: body.data.fields,
        actor: { userId: access.session.userId, unionId: access.session.unionId, actingAsRole: access.session.actingAsRole },
      })
      return reply.code(201).send({ record })
    } catch (error) {
      request.log.error({ err: error, category: request.params.category }, 'Reference data create failed')
      return sendError(reply, error, request.id, 'reference_save_failed')
    }
  })

  app.put<{ Params: { category: string } }>('/api/data/tables/:category/records/batch', async (request, reply) => {
    const access = await requireAccess(request, reply)
    if (!access) return
    const body = parseFillBody(request.body)
    if ('error' in body) return reply.code(400).send({ error: body.error, requestId: request.id })
    try {
      return await fillReferenceDataRecords(access.pool, {
        category: request.params.category,
        column: body.data.column,
        value: body.data.value,
        items: body.data.items,
        actor: { userId: access.session.userId, unionId: access.session.unionId, actingAsRole: access.session.actingAsRole },
      })
    } catch (error) {
      request.log.error({ err: error, category: request.params.category }, 'Reference data fill failed')
      return sendError(reply, error, request.id, 'reference_save_failed')
    }
  })

  app.put<{ Params: { category: string } }>('/api/data/tables/:category/records/paste', async (request, reply) => {
    const access = await requireAccess(request, reply)
    if (!access) return
    const body = parsePasteBody(request.body)
    if ('error' in body) return reply.code(400).send({ error: body.error, requestId: request.id })
    try {
      return await pasteReferenceDataRecords(access.pool, {
        category: request.params.category,
        items: body.data.items,
        actor: { userId: access.session.userId, unionId: access.session.unionId, actingAsRole: access.session.actingAsRole },
      })
    } catch (error) {
      request.log.error({ err: error, category: request.params.category }, 'Reference data paste failed')
      return sendError(reply, error, request.id, 'reference_save_failed')
    }
  })

  app.put<{ Params: { category: string; id: string } }>('/api/data/tables/:category/records/:id/images', async (request, reply) => {
    const access = await requireAccess(request, reply)
    if (!access) return
    const id = uuidSchema.safeParse(request.params.id)
    if (!id.success) return reply.code(404).send({ error: 'reference_record_not_found', requestId: request.id })
    if (!request.isMultipart()) return reply.code(400).send({ error: 'multipart_required', requestId: request.id })
    let keepRaw: string | undefined
    let insertAtRaw: string | undefined
    let column = ''
    let sourceVersionRaw = ''
    const files: BaseImage[] = []
    let imageBytes = 0
    try {
      for await (const part of request.parts()) {
        if (part.type === 'field' && part.fieldname === 'keep') keepRaw = String(part.value ?? '')
        else if (part.type === 'field' && part.fieldname === 'insertAt') insertAtRaw = String(part.value ?? '')
        else if (part.type === 'field' && part.fieldname === 'column') column = String(part.value ?? '').trim()
        else if (part.type === 'field' && part.fieldname === 'sourceVersion') sourceVersionRaw = String(part.value ?? '')
        else if (part.type === 'file') {
          if (!part.mimetype.startsWith('image/')) return reply.code(400).send({ error: 'product_image_type_invalid', requestId: request.id })
          const buffer = await part.toBuffer()
          imageBytes += buffer.byteLength
          if (imageBytes > MAX_IMAGE_UPLOAD_TOTAL_BYTES) return reply.code(413).send({ error: 'image_total_too_large', requestId: request.id })
          files.push({ filename: part.filename || 'image.png', mimetype: part.mimetype, buffer })
        }
      }
    } catch (error) {
      if ((error as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') return reply.code(413).send({ error: 'image_too_large', requestId: request.id })
      throw error
    }
    const sourceVersion = Number(sourceVersionRaw)
    if (!Number.isInteger(sourceVersion) || sourceVersion < 0) return reply.code(400).send({ error: 'reference_images_invalid', requestId: request.id })
    const keepIds = parseReferenceImageKeep(keepRaw ?? '[]')
    if (!keepIds) return reply.code(400).send({ error: 'reference_images_invalid', requestId: request.id })
    const insertAt = parseReferenceImageInsertAt(insertAtRaw, files.length, keepIds.length)
    if (!insertAt) return reply.code(400).send({ error: 'reference_images_invalid', requestId: request.id })
    const client = await access.pool.connect()
    try {
      await client.query('BEGIN')
      const record = await applyReferenceRecordImages(client, config, {
        category: request.params.category,
        id: id.data,
        column,
        sourceVersion,
        keepIds,
        files,
        insertAt,
        actor: { userId: access.session.userId, unionId: access.session.unionId, actingAsRole: access.session.actingAsRole },
      })
      await client.query('COMMIT')
      return { record }
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      request.log.error({ err: error, category: request.params.category, id: request.params.id }, 'Reference image update failed')
      return sendError(reply, error, request.id, 'reference_images_update_failed')
    } finally {
      client.release()
    }
  })

  app.put<{ Params: { category: string; id: string } }>('/api/data/tables/:category/records/:id', async (request, reply) => {
    const access = await requireAccess(request, reply)
    if (!access) return
    const id = uuidSchema.safeParse(request.params.id)
    if (!id.success) return reply.code(404).send({ error: 'reference_record_not_found', requestId: request.id })
    const body = updateBodySchema.safeParse(request.body)
    if (!body.success) return reply.code(400).send({ error: 'reference_fields_invalid', requestId: request.id })
    try {
      const record = await updateReferenceDataRecord(access.pool, {
        category: request.params.category,
        id: id.data,
        fields: body.data.fields,
        sourceVersion: body.data.sourceVersion,
        actor: { userId: access.session.userId, unionId: access.session.unionId, actingAsRole: access.session.actingAsRole },
      })
      return { record }
    } catch (error) {
      request.log.error({ err: error, category: request.params.category, id: request.params.id }, 'Reference data update failed')
      return sendError(reply, error, request.id, 'reference_save_failed')
    }
  })

  app.delete<{ Params: { category: string; id: string } }>('/api/data/tables/:category/records/:id', async (request, reply) => {
    const access = await requireAccess(request, reply)
    if (!access) return
    const id = uuidSchema.safeParse(request.params.id)
    if (!id.success) return reply.code(404).send({ error: 'reference_record_not_found', requestId: request.id })
    try {
      return await deleteReferenceDataRecord(access.pool, {
        category: request.params.category,
        id: id.data,
        actor: { userId: access.session.userId, unionId: access.session.unionId, actingAsRole: access.session.actingAsRole },
      })
    } catch (error) {
      request.log.error({ err: error, category: request.params.category, id: request.params.id }, 'Reference data delete failed')
      return sendError(reply, error, request.id, 'reference_save_failed')
    }
  })
}
