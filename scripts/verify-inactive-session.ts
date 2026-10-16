import '../shared/load-env.js'
import { randomUUID } from 'node:crypto'
import { Client } from 'pg'
import { loadConfig } from '../shared/config.js'
import { createDbPool } from '../shared/db.js'
import { buildApp } from '../api/src/app.js'

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.')

const config = loadConfig()
const client = new Client({ connectionString: process.env.DATABASE_URL })
const pool = createDbPool(process.env.DATABASE_URL, 4)
const userId = randomUUID()
const unionId = `on_verify_inactive_${randomUUID()}`
const sessionId = `verify-inactive-${randomUUID()}`
const recordId = '00000000-0000-0000-0000-000000000001'

const protectedRequests: Array<{ method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; url: string; payload?: unknown }> = [
  { method: 'GET', url: '/api/auth/me' },
  { method: 'POST', url: '/api/auth/acting-role', payload: {} },
  { method: 'GET', url: `/api/users/${unionId}/avatar` },
  { method: 'GET', url: '/api/admin/users' },
  { method: 'GET', url: `/api/admin/jobs/${recordId}` },
  { method: 'GET', url: '/api/quotes' },
  { method: 'GET', url: `/api/quotes/${recordId}` },
  { method: 'GET', url: `/api/quotes/${recordId}/recognition` },
  { method: 'POST', url: `/api/quotes/${recordId}/recognition-view` },
  { method: 'GET', url: `/api/quotes/${recordId}/detail-rows` },
  { method: 'PUT', url: `/api/quotes/${recordId}/detail-rows`, payload: { rows: [] } },
  { method: 'GET', url: `/api/quotes/${recordId}/pricing-inputs` },
  { method: 'PUT', url: `/api/quotes/${recordId}/pricing-inputs`, payload: {} },
  { method: 'GET', url: `/api/quotes/${recordId}/comments` },
  { method: 'GET', url: `/api/quotes/${recordId}/comments/mention-candidates` },
  { method: 'POST', url: `/api/quotes/${recordId}/comments`, payload: {} },
  { method: 'GET', url: `/api/quotes/${recordId}/comments/assets/${recordId}` },
  { method: 'GET', url: `/api/quotes/${recordId}/operation-records` },
  { method: 'GET', url: `/api/quotes/${recordId}/sync-candidates` },
  { method: 'POST', url: `/api/quotes/${recordId}/sync-drafts`, payload: {} },
  { method: 'POST', url: `/api/quotes/${recordId}/sync-drafts/apply`, payload: {} },
  { method: 'PATCH', url: `/api/quotes/${recordId}`, payload: {} },
  { method: 'GET', url: `/api/quotes/${recordId}/references/%E9%93%BE%E6%9D%A1%E6%98%8E%E7%BB%86` },
  { method: 'GET', url: `/api/quotes/${recordId}/images/${recordId}` },
  { method: 'GET', url: `/api/reference-records/%E9%93%BE%E6%9D%A1%E8%A1%A8/${recordId}/images/${recordId}` },
  { method: 'GET', url: '/api/quote-assignees' },
  { method: 'POST', url: `/api/quotes/${recordId}/actions`, payload: { action: 'approve' } },
  { method: 'GET', url: '/api/notifications' },
  { method: 'POST', url: `/api/notifications/${recordId}/read` },
  { method: 'POST', url: '/api/notifications/read-all' },
  { method: 'GET', url: '/api/silver-prices' },
  { method: 'POST', url: '/api/silver-prices', payload: {} },
  { method: 'PUT', url: '/api/reference-table-views/%E9%93%BE%E6%9D%A1%E8%A1%A8', payload: {} },
  { method: 'GET', url: '/api/quotes/events' },
]

try {
  await client.connect()
  await client.query(
    `INSERT INTO users (id, feishu_union_id, name, is_active)
     VALUES ($1, $2, 'inactive-session-probe', false)`,
    [userId, unionId],
  )
  await client.query(
    `INSERT INTO auth_sessions (id, union_id, name, expires_at)
     VALUES ($1, $2, 'inactive-session-probe', now() + interval '10 minutes')`,
    [sessionId, unionId],
  )

  const app = await buildApp(config, pool)
  try {
    const statuses: Record<string, number> = {}
    for (const request of protectedRequests) {
      const response = await app.inject({
        method: request.method,
        url: request.url,
        headers: { cookie: `${config.AUTH_SESSION_COOKIE}=${sessionId}` },
        ...(request.payload === undefined ? {} : { payload: request.payload }),
      })
      statuses[`${request.method} ${request.url}`] = response.statusCode
      if (response.statusCode !== 401) {
        throw new Error(`${request.method} ${request.url} returned ${response.statusCode}, expected 401`)
      }
    }
    console.info(JSON.stringify({ ok: true, checked: protectedRequests.length, statuses }))
  } finally {
    await app.close()
  }
} finally {
  await client.query('DELETE FROM auth_sessions WHERE id = $1', [sessionId]).catch(() => undefined)
  await client.query('DELETE FROM users WHERE id = $1', [userId]).catch(() => undefined)
  await client.end().catch(() => undefined)
  await pool.end().catch(() => undefined)
}
