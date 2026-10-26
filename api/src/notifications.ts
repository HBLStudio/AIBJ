import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { getSessionUnionId } from './feishu-auth.js'
import { businessNotificationCopy } from './business-notification-copy.js'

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
}) {
  const copy = /^(quote|labor|production)\./.test(row.notification_type)
    ? businessNotificationCopy(row.notification_type, row.title, row.body ?? '')
    : null
  return {
    id: row.id,
    type: row.notification_type,
    title: copy?.title ?? row.title,
    body: copy?.body ?? row.body,
    entityType: row.entity_type,
    entityId: row.entity_id,
    actionUrl: row.action_url,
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
    const unionId = await requireRecipient(request, config, pool, reply)
    if (!unionId || !pool) return
    const query = request.query as { limit?: string }
    const parsedLimit = Number.parseInt(query.limit ?? '20', 10)
    const limit = Number.isFinite(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 50) : 20
    const result = await pool.query(
      `SELECT id, notification_type, title, body, entity_type, entity_id, action_url, source, read_at, created_at
       FROM notifications
       WHERE recipient_union_id = $1
       ORDER BY created_at DESC
       LIMIT $2`,
      [unionId, limit],
    )
    const unread = await pool.query(
      'SELECT count(*)::text AS count FROM notifications WHERE recipient_union_id = $1 AND read_at IS NULL',
      [unionId],
    )
    return { notifications: result.rows.map(mapNotification), unreadCount: Number(unread.rows[0]?.count ?? 0) }
  })

  app.get('/api/notifications/:notificationId', async (request, reply) => {
    const unionId = await requireRecipient(request, config, pool, reply)
    if (!unionId || !pool) return
    const params = request.params as { notificationId: string }
    const result = await pool.query(
      'SELECT id, read_at FROM notifications WHERE id = $1 AND recipient_union_id = $2',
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
      `UPDATE notifications SET read_at = COALESCE(read_at, now())
       WHERE id = $1 AND recipient_union_id = $2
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
      'UPDATE notifications SET read_at = now() WHERE recipient_union_id = $1 AND read_at IS NULL',
      [unionId],
    )
    return { updatedCount: result.rowCount ?? 0 }
  })
}
