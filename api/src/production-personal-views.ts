import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { Pool, PoolClient } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { isProductionCategory } from '../../shared/production-workspace-views.js'
import { isProductionView } from '../../shared/production-order-workflow.js'
import { getSessionUser } from './feishu-auth.js'
import { getProductionWorkspaceRoles, hasProductionWorkspaceAccess } from './production-order-access.js'

const base = '/api/production-workspace/personal-views'
const uuid = z.string().uuid()
const columnFilterSchema = z.object({
  field: z.string().trim().min(1).max(100), values: z.array(z.string().max(500)).max(100),
  secondaryValues: z.array(z.string().max(500)).max(100).optional(), empty: z.enum(['empty', 'not_empty']).optional(),
  operator: z.string().max(40).optional(),
}).passthrough()
const stateSchema = z.object({
  order: z.array(z.string().max(100)).max(100), visible: z.array(z.string().max(100)).max(100),
  frozen: z.array(z.string().max(100)).max(100), widths: z.record(z.string().max(100), z.number().finite().min(40).max(2000)),
  query: z.string().max(1000), status: z.string().max(40).refine((value) => isProductionView(value) && value !== 'todo'),
  category: z.string().max(40).refine((value) => value === '' || isProductionCategory(value)),
  filters: z.array(columnFilterSchema).max(50),
  sort: z.union([z.object({ field: z.string().max(100), direction: z.enum(['asc', 'desc']) }), z.null()]),
  pageSize: z.number().int().refine((value) => [10, 20, 50].includes(value)),
}).strict()
const createSchema = z.object({ id: uuid.optional(), name: z.string().trim().min(1).max(40), state: stateSchema })
const patchSchema = z.object({ name: z.string().trim().min(1).max(40).optional(), state: stateSchema.optional(), isDefault: z.boolean().optional() }).refine((value) => Object.keys(value).length > 0)
const orderSchema = z.object({ ids: z.array(uuid).max(20) })
const importSchema = z.object({ views: z.array(z.object({ id: uuid, name: z.string().trim().min(1).max(40), state: stateSchema, sortOrder: z.number().int().min(0).max(19), isDefault: z.boolean() })).max(20) })
type ViewRow = { id: string; name: string; name_key: string; state: unknown; sort_order: number; is_default: boolean; created_at: string; updated_at: string }

function present(row: ViewRow) {
  return { id: row.id, name: row.name, state: row.state, sortOrder: row.sort_order, isDefault: row.is_default, createdAt: row.created_at, updatedAt: row.updated_at }
}
function nameKey(name: string) { return name.trim().normalize('NFKC').toLocaleLowerCase('zh-CN') }
async function access(request: FastifyRequest, reply: FastifyReply, config: AppConfig, pool: Pool | null) {
  const session = await getSessionUser(request, config, pool)
  if (!session) { reply.code(401).send({ error: 'unauthenticated' }); return null }
  if (!pool) { reply.code(503).send({ error: 'database_not_configured' }); return null }
  const roles = await getProductionWorkspaceRoles(pool, session)
  if (!hasProductionWorkspaceAccess(roles)) { reply.code(403).send({ error: 'production_workspace_forbidden' }); return null }
  return { session, pool }
}
async function inAccountTransaction<T>(pool: Pool, unionId: string, action: (client: PoolClient) => Promise<T>) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const owner = await client.query('SELECT feishu_union_id FROM users WHERE feishu_union_id = $1 FOR UPDATE', [unionId])
    if (!owner.rows.length) throw new Error('production_personal_views_owner_missing')
    const result = await action(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally { client.release() }
}
async function listRows(client: PoolClient, unionId: string) {
  return (await client.query<ViewRow>(
    'SELECT id::text, name, name_key, state, sort_order, is_default, created_at::text, updated_at::text FROM production_personal_views WHERE owner_union_id = $1 ORDER BY sort_order, created_at, id',
    [unionId],
  )).rows
}
function failed(request: FastifyRequest, reply: FastifyReply, error: unknown) {
  const code = (error as { code?: string }).code
  if (code === '23505' || code === 'production_personal_view_duplicate_name') return reply.code(409).send({ error: 'production_personal_view_duplicate_name' })
  request.log.error({ err: error }, 'Production personal view request failed')
  return reply.code(500).send({ error: 'production_personal_views_unavailable', requestId: request.id })
}

export async function registerProductionPersonalViewRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get(base, async (request, reply) => {
    const auth = await access(request, reply, config, pool)
    if (!auth) return
    try {
      const rows = await auth.pool.query<ViewRow>(
        'SELECT id::text, name, state, sort_order, is_default, created_at::text, updated_at::text FROM production_personal_views WHERE owner_union_id = $1 ORDER BY sort_order, created_at, id',
        [auth.session.unionId],
      )
      return { views: rows.rows.map(present), maxViews: 20 }
    } catch (error) { return failed(request, reply, error) }
  })
  app.post(base, async (request, reply) => {
    const auth = await access(request, reply, config, pool)
    if (!auth) return
    const parsed = createSchema.safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ error: 'production_personal_view_invalid' })
    const id = parsed.data.id ?? randomUUID()
    try {
      const view = await inAccountTransaction(auth.pool, auth.session.unionId, async (client) => {
        const existing = await client.query<ViewRow>('SELECT id::text, name, state, sort_order, is_default, created_at::text, updated_at::text FROM production_personal_views WHERE id = $1 AND owner_union_id = $2', [id, auth.session.unionId])
        if (existing.rows[0]) return existing.rows[0]
        const rows = await listRows(client, auth.session.unionId)
        if (rows.length >= 20) throw Object.assign(new Error('limit'), { statusCode: 409 })
        if (rows.some((row) => row.name_key === nameKey(parsed.data.name))) throw Object.assign(new Error('duplicate'), { code: 'production_personal_view_duplicate_name' })
        const inserted = await client.query<ViewRow>(
          'INSERT INTO production_personal_views (id, owner_union_id, name, name_key, state, sort_order) VALUES ($1, $2, $3, $4, $5::jsonb, $6) RETURNING id::text, name, state, sort_order, is_default, created_at::text, updated_at::text',
          [id, auth.session.unionId, parsed.data.name, nameKey(parsed.data.name), JSON.stringify(parsed.data.state), rows.length],
        )
        return inserted.rows[0]
      })
      return reply.code(201).send({ view: present(view) })
    } catch (error) { if ((error as { statusCode?: number }).statusCode === 409) return reply.code(409).send({ error: 'production_personal_view_limit' }); return failed(request, reply, error) }
  })
  app.post(base + '/import', async (request, reply) => {
    const auth = await access(request, reply, config, pool)
    if (!auth) return
    const parsed = importSchema.safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ error: 'production_personal_view_invalid' })
    try {
      const views = await inAccountTransaction(auth.pool, auth.session.unionId, async (client) => {
        if ((await listRows(client, auth.session.unionId)).length) throw Object.assign(new Error('already imported'), { statusCode: 409 })
        const items = [...parsed.data.views].sort((a, b) => a.sortOrder - b.sortOrder)
        const defaultSeen = items.filter((item) => item.isDefault).length > 1
        if (defaultSeen || new Set(items.map((item) => item.id)).size !== items.length || new Set(items.map((item) => nameKey(item.name))).size !== items.length) throw Object.assign(new Error('invalid imported views'), { statusCode: 400 })
        for (let index = 0; index < items.length; index++) {
          const item = items[index]
          await client.query('INSERT INTO production_personal_views (id, owner_union_id, name, name_key, state, sort_order, is_default) VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7)', [item.id, auth.session.unionId, item.name, nameKey(item.name), JSON.stringify(item.state), index, item.isDefault])
        }
        return (await listRows(client, auth.session.unionId)).map(present)
      })
      return { views }
    } catch (error) { if ((error as { statusCode?: number }).statusCode === 409) return reply.code(409).send({ error: 'production_personal_views_already_exist' }); return failed(request, reply, error) }
  })
  app.patch<{ Params: { viewId: string } }>(base + '/:viewId', async (request, reply) => {
    const auth = await access(request, reply, config, pool)
    if (!auth) return
    const parsed = patchSchema.safeParse(request.body)
    if (!uuid.safeParse(request.params.viewId).success || !parsed.success) return reply.code(400).send({ error: 'production_personal_view_invalid' })
    try {
      const view = await inAccountTransaction(auth.pool, auth.session.unionId, async (client) => {
        const existing = (await client.query<ViewRow>('SELECT id::text, name, state, sort_order, is_default, created_at::text, updated_at::text FROM production_personal_views WHERE id = $1 AND owner_union_id = $2', [request.params.viewId, auth.session.unionId])).rows[0]
        if (!existing) return null
        const newName = parsed.data.name ?? existing.name
        const duplicates = await client.query<{ id: string }>('SELECT id::text FROM production_personal_views WHERE owner_union_id = $1 AND name_key = $2 AND id <> $3 LIMIT 1', [auth.session.unionId, nameKey(newName), request.params.viewId])
        if (duplicates.rows.length) throw Object.assign(new Error('duplicate'), { code: 'production_personal_view_duplicate_name' })
        if (parsed.data.isDefault === true) await client.query('UPDATE production_personal_views SET is_default = false WHERE owner_union_id = $1 AND is_default', [auth.session.unionId])
        const updated = await client.query<ViewRow>(
          'UPDATE production_personal_views SET name = $3, name_key = $4, state = $5::jsonb, is_default = $6, updated_at = now() WHERE id = $1 AND owner_union_id = $2 RETURNING id::text, name, state, sort_order, is_default, created_at::text, updated_at::text',
          [request.params.viewId, auth.session.unionId, newName, nameKey(newName), JSON.stringify(parsed.data.state ?? existing.state), parsed.data.isDefault ?? existing.is_default],
        )
        return updated.rows[0]
      })
      if (!view) return reply.code(404).send({ error: 'production_personal_view_not_found' })
      return { view: present(view) }
    } catch (error) { return failed(request, reply, error) }
  })
  app.delete<{ Params: { viewId: string } }>(base + '/:viewId', async (request, reply) => {
    const auth = await access(request, reply, config, pool)
    if (!auth) return
    if (!uuid.safeParse(request.params.viewId).success) return reply.code(400).send({ error: 'production_personal_view_invalid' })
    try {
      const views = await inAccountTransaction(auth.pool, auth.session.unionId, async (client) => {
        const deleted = await client.query('DELETE FROM production_personal_views WHERE id = $1 AND owner_union_id = $2 RETURNING id', [request.params.viewId, auth.session.unionId])
        if (!deleted.rows.length) return null
        const rows = await listRows(client, auth.session.unionId)
        for (let index = 0; index < rows.length; index++) await client.query('UPDATE production_personal_views SET sort_order = $3 WHERE id = $1 AND owner_union_id = $2', [rows[index].id, auth.session.unionId, index])
        return rows.map((row) => ({ ...present(row), sortOrder: rows.indexOf(row) }))
      })
      if (!views) return reply.code(404).send({ error: 'production_personal_view_not_found' })
      return { views }
    } catch (error) { return failed(request, reply, error) }
  })
  app.put(base + '/order', async (request, reply) => {
    const auth = await access(request, reply, config, pool)
    if (!auth) return
    const parsed = orderSchema.safeParse(request.body)
    if (!parsed.success || new Set(parsed.data.ids).size !== parsed.data.ids.length) return reply.code(400).send({ error: 'production_personal_view_order_invalid' })
    try {
      const views = await inAccountTransaction(auth.pool, auth.session.unionId, async (client) => {
        const rows = await listRows(client, auth.session.unionId)
        if (rows.length !== parsed.data.ids.length || parsed.data.ids.some((id) => !rows.some((row) => row.id === id))) throw Object.assign(new Error('invalid order'), { statusCode: 400 })
        for (let index = 0; index < parsed.data.ids.length; index++) await client.query('UPDATE production_personal_views SET sort_order = $3, updated_at = now() WHERE id = $1 AND owner_union_id = $2', [parsed.data.ids[index], auth.session.unionId, index])
        return listRows(client, auth.session.unionId)
      })
      return { views: views.map(present) }
    } catch (error) { if ((error as { statusCode?: number }).statusCode === 400) return reply.code(400).send({ error: 'production_personal_view_order_invalid' }); return failed(request, reply, error) }
  })
}
