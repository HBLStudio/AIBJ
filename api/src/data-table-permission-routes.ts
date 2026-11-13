import type { FastifyInstance } from 'fastify'
import type { Pool, PoolClient } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { isDataTable, requireDataTableAccess } from './data-table-permissions.js'
import { SUPPLIER_ROSTER_TABLE } from '../../shared/reference-config.js'
import { supplierRosterSalesBlockedSql } from './supplier-roster-sales-policy.js'

const grantSchema = z.object({ unionId: z.string().trim().min(1).max(200), permission: z.enum(['read', 'edit']), enabled: z.boolean() })
type PersonRow = { union_id: string; name: string; avatar_url: string | null; is_active: boolean; permission?: string; roster_blocked?: boolean }
const person = (row: PersonRow, roster = false) => ({ unionId: row.union_id, name: row.name, avatarUrl: row.avatar_url, isActive: row.is_active, ...(roster && row.roster_blocked ? { authorizationBlocked: true } : {}) })

export async function registerDataTablePermissionRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get<{ Params: { category: string } }>('/api/data/tables/:category/permissions', async (request, reply) => {
    const access = await requireDataTableAccess(request, reply, config, pool, request.params.category)
    if (!access) return
    if (!access.permission?.canManage) return reply.code(403).send({ error: 'data_table_manage_forbidden' })
    const members = await access.pool.query<PersonRow>(
      `SELECT g.permission, u.feishu_union_id AS union_id, u.name, u.avatar_url, u.is_active, ${supplierRosterSalesBlockedSql('u.id')} AS roster_blocked
       FROM data_table_grants g JOIN users u ON u.feishu_union_id = g.union_id
       WHERE g.category = $1 ORDER BY u.name, u.feishu_union_id`, [request.params.category],
    )
    const managers = await access.pool.query<PersonRow>(
      `SELECT u.feishu_union_id AS union_id, u.name, u.avatar_url, u.is_active, ${supplierRosterSalesBlockedSql('u.id')} AS roster_blocked
       FROM data_permission_managers m JOIN users u ON u.feishu_union_id = m.union_id ORDER BY u.name`,
    )
    const member = (row: PersonRow) => person(row, request.params.category === SUPPLIER_ROSTER_TABLE)
    return { readers: members.rows.filter((row) => row.permission === 'read').map(member), editors: members.rows.filter((row) => row.permission === 'edit').map(member), managers: managers.rows.map(member) }
  })

  app.get<{ Querystring: { q?: string; category?: string } }>('/api/data/permission-people', async (request, reply) => {
    const access = await requireDataTableAccess(request, reply, config, pool)
    if (!access) return
    if (![...access.permissions.values()].some((item) => item.canManage)) return reply.code(403).send({ error: 'data_table_manage_forbidden' })
    const category = request.query.category
    if (category !== undefined && !isDataTable(category)) return reply.code(400).send({ error: 'data_table_permission_invalid' })
    if (category && !access.permissions.get(category)?.canManage) return reply.code(403).send({ error: 'data_table_manage_forbidden' })
    const q = String(request.query.q ?? '').trim().slice(0, 100)
    if (!q) return { users: [] }
    const result = await access.pool.query<PersonRow>(
      `SELECT feishu_union_id AS union_id, name, avatar_url, is_active FROM users
       WHERE is_active = true AND feishu_union_id IS NOT NULL AND strpos(lower(name), lower($1)) > 0
       ${category === SUPPLIER_ROSTER_TABLE ? `AND NOT ${supplierRosterSalesBlockedSql('users.id')}` : ''}
       ORDER BY name, feishu_union_id LIMIT 30`, [q],
    )
    return { users: result.rows.map(row => person(row)) }
  })

  app.put<{ Params: { category: string } }>('/api/data/tables/:category/permissions', async (request, reply) => {
    const access = await requireDataTableAccess(request, reply, config, pool, request.params.category)
    if (!access) return
    if (!access.permission?.canManage) return reply.code(403).send({ error: 'data_table_manage_forbidden' })
    const parsed = grantSchema.safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ error: 'data_table_permission_invalid' })
    const { unionId, permission, enabled } = parsed.data
    let client: PoolClient | undefined
    try {
      client = await access.pool.connect()
      await client.query('BEGIN')
      const target = await client.query<{ is_active: boolean }>('SELECT is_active FROM users WHERE feishu_union_id = $1 FOR UPDATE', [unionId])
      if (!target.rows[0] || (enabled && !target.rows[0].is_active)) {
        await client.query('ROLLBACK')
        return reply.code(400).send({ error: 'data_table_person_inactive' })
      }
      if (enabled && request.params.category === SUPPLIER_ROSTER_TABLE) {
        const roles = await client.query<{ roster_blocked: boolean }>(`SELECT ${supplierRosterSalesBlockedSql('u.id')} AS roster_blocked FROM users u WHERE u.feishu_union_id = $1`, [unionId])
        if (!roles.rows[0] || roles.rows[0].roster_blocked) {
          await client.query('ROLLBACK')
          return reply.code(400).send({ error: 'supplier_roster_sales_forbidden' })
        }
      }
      const changed = enabled
        ? await client.query(`INSERT INTO data_table_grants (category, union_id, permission, created_by_union_id)
            VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING union_id`, [request.params.category, unionId, permission, access.session.unionId])
        : await client.query('DELETE FROM data_table_grants WHERE category = $1 AND union_id = $2 AND permission = $3 RETURNING union_id', [request.params.category, unionId, permission])
      if (changed.rows.length) await client.query(
        `INSERT INTO data_table_permission_events (category, union_id, permission, enabled, actor_union_id)
         VALUES ($1, $2, $3, $4, $5)`, [request.params.category, unionId, permission, enabled, access.session.unionId],
      )
      await client.query('COMMIT')
      return { ok: true }
    } catch (error) {
      await client?.query('ROLLBACK').catch(() => undefined)
      request.log.error({ err: error, category: request.params.category }, 'Data table permission save failed')
      return reply.code(503).send({ error: 'data_table_permission_save_failed', requestId: request.id })
    } finally { client?.release() }
  })
}
