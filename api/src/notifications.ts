import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { getSessionUnionId, getSessionUser } from './feishu-auth.js'
import { businessNotificationCopy } from './business-notification-copy.js'
import { productionNotificationPath } from '../../shared/production-notification-navigation.js'
import { encodeNotificationCursor, notificationBusinessIdSql, notificationCursor } from './notification-list-query.js'
import { loadProductionNotificationContexts } from './production-notification-context.js'
import { supplierRosterNoticeVisibleSql } from './supplier-roster-sales-policy.js'
import { notificationTestRecordSql, unscopedNotificationAlertSql } from './test-record-bypass-sql.js'

const regularNotificationSql = `NOT (${notificationTestRecordSql('n.entity_type', 'n.entity_id')})
  AND NOT (${unscopedNotificationAlertSql('n')})
  AND n.source IS DISTINCT FROM 'comment_withdrawal_waiting'`

function mapNotification(row: {
  id: string
  notification_type: string
  title: string
  body: string | null
  entity_type: string | null
  entity_id: string | null
  action_url: string | null
  source: string | null
  read_at: Date | string | null
  created_at: Date | string
  business_id?: string | null
  actor_name?: string | null
}) {
  const copy = /^(quote|labor|production|contract)\./.test(row.notification_type)
    ? businessNotificationCopy(row.notification_type, row.title, row.body ?? '')
    : null
  return {
    id: row.id,
    type: row.notification_type,
    title: copy?.title ?? row.title,
    body: copy?.body ?? row.body,
    entityType: row.entity_type,
    entityId: row.entity_id,
    actionUrl: row.notification_type.startsWith('production.')
      ? productionNotificationPath(row.notification_type, row.business_id, row.entity_id) : row.action_url,
    businessId: row.business_id ?? null,
    source: row.source,
    readAt: row.read_at,
    createdAt: row.created_at,
  }
}

async function requireRecipient(
  request: FastifyRequest,
  config: AppConfig,
  pool: Pool | null,
  reply: FastifyReply,
) {
  const unionId = await getSessionUnionId(request, config, pool)
  if (!unionId) {
    reply.code(401).send({ error: 'unauthenticated' })
    return null
  }
  if (!pool) {
    reply.code(503).send({ error: 'database_not_configured' })
    return null
  }
  return unionId
}

export async function registerNotificationRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get('/api/notifications', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const unionId = session.unionId
    const query = request.query as { limit?: string; unread?: string; query?: string; cursor?: string }
    const parsedLimit = Number.parseInt(query.limit ?? '20', 10)
    const limit = Number.isFinite(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 50) : 20
    const cursor = query.cursor ? notificationCursor(query.cursor) : null
    if (query.cursor && !cursor) return reply.code(400).send({ error: 'invalid_notification_cursor' })
    const conditions = ['n.recipient_union_id = $1', supplierRosterNoticeVisibleSql('n.notification_type', '$1'), regularNotificationSql]
    const values: unknown[] = [unionId]
    const add = (value: unknown) => { values.push(value); return `$${values.length}` }
    if (query.unread === 'true') conditions.push('n.read_at IS NULL')
    const search = query.query?.trim().slice(0, 100)
    if (search) {
      const term = add(`%${search.replace(/[\\%_]/g, '\\$&')}%`)
      conditions.push(`(n.title ILIKE ${term} OR n.body ILIKE ${term} OR n.entity_id::text ILIKE ${term} OR (${notificationBusinessIdSql}) ILIKE ${term})`)
    }
    if (cursor) conditions.push(`(n.created_at, n.id) < (${add(cursor.time)}::timestamptz, ${add(cursor.id)}::uuid)`)
    const result = await pool.query(
      `SELECT n.id, n.notification_type, n.title, n.body, n.entity_type, n.entity_id, n.action_url, n.source, n.read_at, n.created_at,
         n.created_at::text AS cursor_created_at, ${notificationBusinessIdSql} AS business_id,
         (SELECT name FROM users WHERE feishu_union_id = n.actor_union_id) AS actor_name
       FROM notifications n
       WHERE ${conditions.join(' AND ')}
       ORDER BY n.created_at DESC, n.id DESC
       LIMIT ${add(limit + 1)}`,
      values,
    )
    const unread = await pool.query(
      `SELECT count(*)::text AS count FROM notifications n WHERE recipient_union_id = $1 AND read_at IS NULL
        AND ${supplierRosterNoticeVisibleSql('notification_type', '$1')} AND ${regularNotificationSql}`,
      [unionId],
    )
    const records = result.rows.slice(0, limit)
    const contexts = await loadProductionNotificationContexts(pool, config, unionId,
      records.filter(row => row.notification_type.startsWith('production.')).map(row => row.entity_id).filter(Boolean), session)
    const last = records.at(-1)
    return { notifications: records.map(row => {
      const result = mapNotification(row)
      const context = contexts.get(row.entity_id)
      return { ...result, ...(context ? { fields: [...context.fields, ...(row.actor_name?.trim() ? [{ label: '操作人', value: row.actor_name.trim() }] : [])] } : {}) }
    }), unreadCount: Number(unread.rows[0]?.count ?? 0),
      nextCursor: result.rows.length > limit && last ? encodeNotificationCursor(last.cursor_created_at, last.id) : null }
  })

  app.get('/api/notifications/:notificationId', async (request, reply) => {
    const unionId = await requireRecipient(request, config, pool, reply)
    if (!unionId || !pool) return
    const params = request.params as { notificationId: string }
    const result = await pool.query(
      `SELECT id, read_at FROM notifications n WHERE id = $1 AND recipient_union_id = $2 AND ${regularNotificationSql}`,
      [params.notificationId, unionId],
    )
    if (!result.rowCount) return reply.code(404).send({ error: 'notification_not_found' })
    return { notificationId: result.rows[0].id, readAt: result.rows[0].read_at }
  })

  app.post('/api/notifications/:notificationId/read', async (request, reply) => {
    const unionId = await requireRecipient(request, config, pool, reply)
    if (!unionId || !pool) return
    const params = request.params as { notificationId: string }
    const result = await pool.query(
      `UPDATE notifications n SET read_at = COALESCE(read_at, now())
       WHERE id = $1 AND recipient_union_id = $2 AND ${regularNotificationSql}
       RETURNING id, read_at`,
      [params.notificationId, unionId],
    )
    if (!result.rowCount) return reply.code(404).send({ error: 'notification_not_found' })
    return { notificationId: result.rows[0].id, readAt: result.rows[0].read_at }
  })

  app.post('/api/notifications/read-all', async (request, reply) => {
    const unionId = await requireRecipient(request, config, pool, reply)
    if (!unionId || !pool) return
    const result = await pool.query(
      `UPDATE notifications n SET read_at = now() WHERE recipient_union_id = $1 AND read_at IS NULL AND ${regularNotificationSql}`,
      [unionId],
    )
    return { updatedCount: result.rowCount ?? 0 }
  })
}
