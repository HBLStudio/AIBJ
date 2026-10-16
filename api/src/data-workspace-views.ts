import crypto from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { DATA_WORKSPACE_TABLE_NAMES } from '../../shared/reference-config.js'
import { sanitizeDataWorkspaceDuplicateKeyFields } from '../../shared/data-workspace-duplicate.js'
import { getSessionUser } from './feishu-auth.js'
import { getDataWorkspaceRoles, hasDataWorkspaceAccess } from './data-workspace-access.js'

export const DATA_WORKSPACE_VIEWS_MAX = 40
const VIEW_NAME_MAX = 40

const viewKindSchema = z.enum(['table', 'kanban'])
const emptyViewState = {
  search: '',
  columnFilters: [] as Array<{ field: string; values: string[]; empty?: 'empty' | 'not_empty'; operator?: string }>,
  sortField: '',
  sortDirection: 'asc' as const,
  groupField: '',
  syncStatus: '' as const,
  hiddenColumns: [] as string[],
  columnOrder: [] as string[],
  duplicateKeyFields: [] as string[],
}
const viewStateSchema = z.object({
  search: z.string().max(200).default(''),
  columnFilters: z.array(z.object({
    field: z.string().min(1).max(80),
    values: z.array(z.string().max(200)).max(50),
    empty: z.union([z.literal('empty'), z.literal('not_empty')]).optional(),
    operator: z.string().max(40).optional(),
  })).max(40).default([]),
  sortField: z.string().max(80).default(''),
  sortDirection: z.enum(['asc', 'desc']).default('asc'),
  groupField: z.string().max(80).default(''),
  syncStatus: z.union([z.literal(''), z.literal('pending'), z.literal('failed')]).default(''),
  hiddenColumns: z.array(z.string().max(80)).max(200).default([]),
  columnOrder: z.array(z.string().max(80)).max(200).default([]),
  duplicateKeyFields: z.array(z.string().max(80)).max(12).default([]),
})
const createBodySchema = z.object({
  name: z.string().trim().min(1).max(VIEW_NAME_MAX),
  kind: viewKindSchema.default('table'),
  state: viewStateSchema.default(emptyViewState),
})
const patchBodySchema = z.object({
  name: z.string().trim().min(1).max(VIEW_NAME_MAX).optional(),
  kind: viewKindSchema.optional(),
  state: viewStateSchema.optional(),
})
const importBodySchema = z.object({
  views: z.array(z.object({
    id: z.string().uuid().optional(),
    name: z.string().trim().min(1).max(VIEW_NAME_MAX),
    kind: viewKindSchema.default('table'),
    state: viewStateSchema.default(emptyViewState),
  })).min(1).max(DATA_WORKSPACE_VIEWS_MAX),
})

type ViewRow = {
  id: string
  name: string
  kind: 'table' | 'kanban'
  state: unknown
  sort_order: number
}

function knownCategory(category: string) {
  return (DATA_WORKSPACE_TABLE_NAMES as readonly string[]).includes(category)
}

function storedViewState(state: z.infer<typeof viewStateSchema>) {
  return { ...state, duplicateKeyFields: sanitizeDataWorkspaceDuplicateKeyFields(state.duplicateKeyFields) }
}

function publicView(row: ViewRow) {
  const parsed = viewStateSchema.safeParse(row.state)
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    state: parsed.success ? storedViewState(parsed.data) : emptyViewState,
    sortOrder: row.sort_order,
  }
}

export async function registerDataWorkspaceViewRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  const requireAccess = async (request: Parameters<typeof getSessionUser>[0], reply: { code: (status: number) => { send: (body: unknown) => unknown } }, category: string) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) {
      reply.code(401).send({ error: 'unauthenticated' })
      return null
    }
    if (!pool) {
      reply.code(503).send({ error: 'database_not_configured' })
      return null
    }
    if (!knownCategory(category)) {
      reply.code(400).send({ error: 'reference_table_unknown' })
      return null
    }
    const roles = await getDataWorkspaceRoles(pool, session)
    if (!hasDataWorkspaceAccess(roles)) {
      reply.code(403).send({ error: 'data_workspace_forbidden' })
      return null
    }
    if (!session.unionId) {
      reply.code(403).send({ error: 'data_workspace_forbidden' })
      return null
    }
    return { session, pool, unionId: session.unionId }
  }

  const listOwned = (db: Pool, unionId: string, category: string) => db.query<ViewRow>(
    `SELECT id::text AS id, name, kind, state, sort_order
       FROM data_workspace_views
      WHERE owner_union_id = $1 AND category = $2
      ORDER BY sort_order ASC, created_at ASC, id ASC`,
    [unionId, category],
  )

  app.get<{ Params: { category: string } }>('/api/data/tables/:category/views', async (request, reply) => {
    const access = await requireAccess(request, reply, request.params.category)
    if (!access) return
    try {
      const result = await listOwned(access.pool, access.unionId, request.params.category)
      return { views: result.rows.map(publicView) }
    } catch (error) {
      request.log.error({ err: error }, 'Data workspace views list failed')
      return reply.code(500).send({ error: 'data_workspace_views_unavailable', requestId: request.id })
    }
  })

  app.post<{ Params: { category: string } }>('/api/data/tables/:category/views/import', async (request, reply) => {
    const access = await requireAccess(request, reply, request.params.category)
    if (!access) return
    const parsed = importBodySchema.safeParse(request.body ?? {})
    if (!parsed.success) return reply.code(400).send({ error: 'data_workspace_view_invalid' })
    const client = await access.pool.connect()
    try {
      await client.query('BEGIN')
      const existing = await client.query<{ total: number }>(
        'SELECT count(*)::int AS total FROM data_workspace_views WHERE owner_union_id = $1 AND category = $2 FOR UPDATE',
        [access.unionId, request.params.category],
      )
      if ((existing.rows[0]?.total ?? 0) > 0) {
        await client.query('ROLLBACK')
        return reply.code(409).send({ error: 'data_workspace_views_import_not_empty' })
      }
      const inserted: ViewRow[] = []
      for (const [index, view] of parsed.data.views.entries()) {
        const id = view.id ?? crypto.randomUUID()
        const row = await client.query<ViewRow>(
          `INSERT INTO data_workspace_views (id, owner_union_id, category, name, kind, state, sort_order)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
           RETURNING id::text AS id, name, kind, state, sort_order`,
          [id, access.unionId, request.params.category, view.name, view.kind, JSON.stringify(storedViewState(view.state)), index],
        )
        inserted.push(row.rows[0]!)
      }
      await client.query('COMMIT')
      return { views: inserted.map(publicView) }
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      request.log.error({ err: error }, 'Data workspace views import failed')
      return reply.code(500).send({ error: 'data_workspace_views_unavailable', requestId: request.id })
    } finally {
      client.release()
    }
  })

  app.post<{ Params: { category: string } }>('/api/data/tables/:category/views', async (request, reply) => {
    const access = await requireAccess(request, reply, request.params.category)
    if (!access) return
    const parsed = createBodySchema.safeParse(request.body ?? {})
    if (!parsed.success) return reply.code(400).send({ error: 'data_workspace_view_invalid' })
    try {
      const count = await access.pool.query<{ total: number }>(
        'SELECT count(*)::int AS total FROM data_workspace_views WHERE owner_union_id = $1 AND category = $2',
        [access.unionId, request.params.category],
      )
      if ((count.rows[0]?.total ?? 0) >= DATA_WORKSPACE_VIEWS_MAX) {
        return reply.code(400).send({ error: 'data_workspace_views_too_many' })
      }
      const nextOrder = await access.pool.query<{ next: number }>(
        'SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM data_workspace_views WHERE owner_union_id = $1 AND category = $2',
        [access.unionId, request.params.category],
      )
      const row = await access.pool.query<ViewRow>(
        `INSERT INTO data_workspace_views (id, owner_union_id, category, name, kind, state, sort_order)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
         RETURNING id::text AS id, name, kind, state, sort_order`,
        [crypto.randomUUID(), access.unionId, request.params.category, parsed.data.name, parsed.data.kind, JSON.stringify(storedViewState(parsed.data.state)), nextOrder.rows[0]?.next ?? 0],
      )
      return { view: publicView(row.rows[0]!) }
    } catch (error) {
      request.log.error({ err: error }, 'Data workspace view create failed')
      return reply.code(500).send({ error: 'data_workspace_views_unavailable', requestId: request.id })
    }
  })

  app.patch<{ Params: { category: string; viewId: string } }>('/api/data/tables/:category/views/:viewId', async (request, reply) => {
    const access = await requireAccess(request, reply, request.params.category)
    if (!access) return
    if (!z.string().uuid().safeParse(request.params.viewId).success) return reply.code(400).send({ error: 'data_workspace_view_invalid' })
    const parsed = patchBodySchema.safeParse(request.body ?? {})
    if (!parsed.success || (parsed.data.name === undefined && parsed.data.kind === undefined && parsed.data.state === undefined)) {
      return reply.code(400).send({ error: 'data_workspace_view_invalid' })
    }
    try {
      const row = await access.pool.query<ViewRow>(
        `UPDATE data_workspace_views
            SET name = COALESCE($4, name),
                kind = COALESCE($5, kind),
                state = COALESCE($6::jsonb, state)
          WHERE id = $1 AND owner_union_id = $2 AND category = $3
          RETURNING id::text AS id, name, kind, state, sort_order`,
        [
          request.params.viewId,
          access.unionId,
          request.params.category,
          parsed.data.name ?? null,
          parsed.data.kind ?? null,
          parsed.data.state === undefined ? null : JSON.stringify(storedViewState(parsed.data.state)),
        ],
      )
      if (!row.rows[0]) return reply.code(404).send({ error: 'data_workspace_view_not_found' })
      return { view: publicView(row.rows[0]) }
    } catch (error) {
      request.log.error({ err: error }, 'Data workspace view update failed')
      return reply.code(500).send({ error: 'data_workspace_views_unavailable', requestId: request.id })
    }
  })

  app.delete<{ Params: { category: string; viewId: string } }>('/api/data/tables/:category/views/:viewId', async (request, reply) => {
    const access = await requireAccess(request, reply, request.params.category)
    if (!access) return
    if (!z.string().uuid().safeParse(request.params.viewId).success) return reply.code(400).send({ error: 'data_workspace_view_invalid' })
    const client = await access.pool.connect()
    try {
      await client.query('BEGIN')
      const existing = await client.query<{ id: string }>(
        'SELECT id::text AS id FROM data_workspace_views WHERE owner_union_id = $1 AND category = $2 FOR UPDATE',
        [access.unionId, request.params.category],
      )
      if (existing.rowCount === 1 && existing.rows[0]?.id === request.params.viewId) {
        await client.query('ROLLBACK')
        return reply.code(400).send({ error: 'data_workspace_view_required' })
      }
      const deleted = await client.query(
        'DELETE FROM data_workspace_views WHERE id = $1 AND owner_union_id = $2 AND category = $3',
        [request.params.viewId, access.unionId, request.params.category],
      )
      if (!deleted.rowCount) {
        await client.query('ROLLBACK')
        return reply.code(404).send({ error: 'data_workspace_view_not_found' })
      }
      await client.query('COMMIT')
      return { ok: true }
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      request.log.error({ err: error }, 'Data workspace view delete failed')
      return reply.code(500).send({ error: 'data_workspace_views_unavailable', requestId: request.id })
    } finally {
      client.release()
    }
  })
}
