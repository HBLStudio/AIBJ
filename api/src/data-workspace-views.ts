import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { Pool, PoolClient } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { requireDataTableAccess } from './data-table-permissions.js'
import { DATA_WORKSPACE_VIEWS_MAX, createViewSchema, patchViewSchema, publicView, storedViewState, type DataViewRow } from './data-workspace-view-model.js'

export { DATA_WORKSPACE_VIEWS_MAX } from './data-workspace-view-model.js'
const base = '/api/data/tables/:category/views'
const columns = 'id::text AS id, name, kind, state, sort_order, is_default, revision'
const listViews = async (db: Pick<Pool, 'query'> | PoolClient, category: string) =>
  (await db.query<DataViewRow>(`SELECT ${columns} FROM data_workspace_public_views WHERE category = $1 ORDER BY sort_order, created_at, id`, [category])).rows
// Serialize all writes for the table, including empty lists, limits and default changes.
const lockTable = (db: PoolClient, category: string) => db.query("SELECT pg_advisory_xact_lock(hashtextextended('data-public-view:' || $1, 0))", [category])
const duplicateName = (rows: DataViewRow[], name: string, except?: string) => rows.some((row) => row.id !== except && row.name.toLocaleLowerCase() === name.toLocaleLowerCase())
const revisionsSchema = z.array(z.object({ id: z.string().uuid(), revision: z.number().int().positive() })).min(1).max(DATA_WORKSPACE_VIEWS_MAX)

export async function registerDataWorkspaceViewRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  const access = (request: FastifyRequest, reply: FastifyReply, category: string, edit = false) => requireDataTableAccess(request, reply, config, pool, category, edit)
  const mutate = async (request: FastifyRequest, reply: FastifyReply, db: Pool, category: string,
    run: (client: PoolClient, rows: DataViewRow[]) => Promise<unknown>) => {
    let client: PoolClient | undefined
    try {
      client = await db.connect(); await client.query('BEGIN'); await lockTable(client, category)
      const result = await run(client, await listViews(client, category))
      if (reply.sent) await client.query('ROLLBACK')
      else await client.query('COMMIT')
      return result
    } catch (error) {
      await client?.query('ROLLBACK').catch(() => undefined)
      request.log.error({ err: error, category }, 'Public data view mutation failed')
      return reply.code(503).send({ error: 'data_workspace_views_unavailable', requestId: request.id })
    } finally { client?.release() }
  }
  app.get<{ Params: { category: string } }>(base, async (request, reply) => {
    const auth = await access(request, reply, request.params.category); if (!auth) return
    try { return { views: (await listViews(auth.pool, request.params.category)).map(publicView) } }
    catch (error) {
      request.log.error({ err: error }, 'Public data views list failed')
      return reply.code(503).send({ error: 'data_workspace_views_unavailable', requestId: request.id })
    }
  })
  // Old devices must never republish a deleted personal view from localStorage.
  app.post<{ Params: { category: string } }>(base + '/import', async (request, reply) => {
    if (!await access(request, reply, request.params.category, true)) return
    return reply.code(410).send({ error: 'data_workspace_personal_views_retired' })
  })
  app.post<{ Params: { category: string } }>(base, async (request, reply) => {
    const category = request.params.category, auth = await access(request, reply, category, true); if (!auth) return
    const parsed = createViewSchema.safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ error: 'data_workspace_view_invalid' })
    return mutate(request, reply, auth.pool, category, async (client, rows) => {
      const value = parsed.data, existing = rows.find((row) => row.id === value.id)
      if (existing) {
        if (existing.name !== value.name || existing.kind !== value.kind || JSON.stringify(storedViewState(value.state)) !== JSON.stringify(publicView(existing).state)) return reply.code(409).send({ error: 'data_workspace_view_conflict' })
        return { view: publicView(existing) }
      }
      if (rows.length >= DATA_WORKSPACE_VIEWS_MAX) return reply.code(400).send({ error: 'data_workspace_views_too_many' })
      if (duplicateName(rows, value.name)) return reply.code(409).send({ error: 'data_workspace_view_duplicate_name' })
      const inserted = await client.query<DataViewRow>(`INSERT INTO data_workspace_public_views (id, category, name, kind, state, sort_order, is_default, updated_by_union_id)
        VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8) RETURNING ${columns}`,
        [value.id, category, value.name, value.kind, JSON.stringify(storedViewState(value.state)), Math.max(-1, ...rows.map((row) => row.sort_order)) + 1, !rows.length, auth.session.unionId])
      return { view: publicView(inserted.rows[0]!) }
    })
  })
  app.put<{ Params: { category: string } }>(base + '/order', async (request, reply) => {
    const category = request.params.category, auth = await access(request, reply, category, true); if (!auth) return
    const parsed = z.object({ views: revisionsSchema }).safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ error: 'data_workspace_view_invalid' })
    return mutate(request, reply, auth.pool, category, async (client, rows) => {
      const ordered = parsed.data.views
      if (ordered.length !== rows.length || new Set(ordered.map((row) => row.id)).size !== rows.length || ordered.some((item) => !rows.some((row) => row.id === item.id && row.revision === item.revision))) return reply.code(409).send({ error: 'data_workspace_view_conflict' })
      for (const [index, item] of ordered.entries()) await client.query('UPDATE data_workspace_public_views SET sort_order = $3, revision = revision + 1, updated_by_union_id = $4 WHERE id = $1 AND category = $2', [item.id, category, index, auth.session.unionId])
      return { views: (await listViews(client, category)).map(publicView) }
    })
  })
  app.patch<{ Params: { category: string; viewId: string } }>(base + '/:viewId', async (request, reply) => {
    const category = request.params.category, auth = await access(request, reply, category, true); if (!auth) return
    const parsed = patchViewSchema.safeParse(request.body)
    if (!z.string().uuid().safeParse(request.params.viewId).success || !parsed.success) return reply.code(400).send({ error: 'data_workspace_view_invalid' })
    return mutate(request, reply, auth.pool, category, async (client, rows) => {
      const row = rows.find((item) => item.id === request.params.viewId), value = parsed.data
      if (!row) return reply.code(404).send({ error: 'data_workspace_view_not_found' })
      if (row.revision !== value.revision) return reply.code(409).send({ error: 'data_workspace_view_conflict' })
      if (value.name && duplicateName(rows, value.name, row.id)) return reply.code(409).send({ error: 'data_workspace_view_duplicate_name' })
      if (value.isDefault) await client.query('UPDATE data_workspace_public_views SET is_default = false, revision = revision + 1 WHERE category = $1 AND is_default = true AND id <> $2', [category, row.id])
      const result = await client.query<DataViewRow>(`UPDATE data_workspace_public_views SET name = COALESCE($3, name), kind = COALESCE($4, kind), state = COALESCE($5::jsonb, state),
        is_default = COALESCE($6, is_default), revision = revision + 1, updated_by_union_id = $7 WHERE id = $1 AND category = $2 RETURNING ${columns}`,
        [row.id, category, value.name ?? null, value.kind ?? null, value.state === undefined ? null : JSON.stringify(storedViewState(value.state)), value.isDefault ?? null, auth.session.unionId])
      return { view: publicView(result.rows[0]!), views: (await listViews(client, category)).map(publicView) }
    })
  })
  app.delete<{ Params: { category: string; viewId: string } }>(base + '/:viewId', async (request, reply) => {
    const category = request.params.category, auth = await access(request, reply, category, true); if (!auth) return
    const parsed = z.object({ revision: z.number().int().positive() }).safeParse(request.body)
    if (!z.string().uuid().safeParse(request.params.viewId).success || !parsed.success) return reply.code(400).send({ error: 'data_workspace_view_invalid' })
    return mutate(request, reply, auth.pool, category, async (client, rows) => {
      const row = rows.find((item) => item.id === request.params.viewId)
      if (!row) return reply.code(404).send({ error: 'data_workspace_view_not_found' })
      if (row.revision !== parsed.data.revision) return reply.code(409).send({ error: 'data_workspace_view_conflict' })
      if (rows.length <= 1) return reply.code(400).send({ error: 'data_workspace_view_required' })
      await client.query('DELETE FROM data_workspace_public_views WHERE id = $1 AND category = $2', [row.id, category])
      if (row.is_default) await client.query('UPDATE data_workspace_public_views SET is_default = true, revision = revision + 1, updated_by_union_id = $2 WHERE id = $1', [rows.find((item) => item.id !== row.id)!.id, auth.session.unionId])
      return { views: (await listViews(client, category)).map(publicView) }
    })
  })
}
