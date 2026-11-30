import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { MAX_IMAGE_UPLOAD_TOTAL_BYTES } from '../../shared/upload-limits.js'
import type { BaseImage } from './feishu-base.js'
import { requireDataTableAccess } from './data-table-permissions.js'
import { registerSupplierRosterImportRoutes } from './supplier-roster-import.js'
import { registerSupplierRosterExportRoutes } from './supplier-roster-export.js'
import { uuidSchema, createBodySchema, updateBodySchema, parseFillBody, parsePasteBody, sendError } from './reference-data-route-inputs.js'
import { listDataWorkspaceTablesWithNavOrder } from './data-workspace-nav-order.js'
import { parseDuplicateKeyFields } from '../../shared/data-workspace-duplicate.js'
import { parseReferenceColumnFilters, parseReferenceSortRules } from './reference-filters.js'
import {
  applyReferenceRecordImages,
  parseReferenceImageInsertAt,
  parseReferenceImageKeep,
} from './reference-data-images.js'
import { fillReferenceDataRecords } from './reference-data-fill.js'
import { pasteReferenceDataRecords } from './reference-data-paste.js'
import {
  listReferenceChangeLogs,
  parseReferenceChangeLogCursor,
  parseReferenceChangeLogPageSize,
  parseReferenceChangeLogRecordId,
} from './reference-data-change-log.js'
import { listPurchaserUsers } from './purchaser-users.js'
import {
  createReferenceDataRecord,
  deleteReferenceDataRecord,
  getReferenceDataRecord,
  listReferenceDataRecords,
  listReferenceDataTables,
  listReferenceDuplicateIds,
  updateReferenceDataRecord,
} from './reference-data.js'

export async function registerReferenceDataRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  await registerSupplierRosterImportRoutes(app, config, pool)
  await registerSupplierRosterExportRoutes(app, config, pool)
  const requireAccess = (request: FastifyRequest, reply: FastifyReply) => {
    const category = (request.params as { category?: string }).category
    return requireDataTableAccess(request, reply, config, pool, category, category !== undefined && request.method !== 'GET')
  }

  app.get('/api/data/purchasers', async (request, reply) => {
    const access = await requireAccess(request, reply)
    if (!access) return
    if (!access.permissions.get('供应商花名册')?.canRead) return reply.code(403).send({ error: 'data_table_read_forbidden' })
    return listPurchaserUsers(access.pool)
  })

  app.get('/api/data/tables', async (request, reply) => {
    const access = await requireAccess(request, reply)
    if (!access) return
    try {
      const tables = (await listReferenceDataTables(access.pool))
        .filter((table) => access.permissions.get(table.category)?.canRead)
        .map((table) => ({ ...table, permissions: access.permissions.get(table.category)! }))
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
    searchScope?: string
    filterField?: string
    filterValue?: string
    columnFilters?: string
    columnFilterLogic?: string
    sortRules?: string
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
      const parsedSortRules = parseReferenceSortRules(request.query.sortRules)
      if (request.query.sortRules !== undefined && !parsedSortRules) {
        return reply.code(400).send({ error: 'invalid_reference_sort_rules', requestId: request.id })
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
          searchScope: request.query.searchScope,
          filterField: request.query.filterField,
          filterValue: request.query.filterValue,
          columnFilters: parsedColumnFilters?.length ? parsedColumnFilters : undefined,
          columnFilterLogic: request.query.columnFilterLogic === 'or' ? 'or' : 'and',
          sortRules: parsedSortRules ?? undefined,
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
