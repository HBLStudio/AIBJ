import '../shared/load-env.js'
import { randomUUID } from 'node:crypto'
import { Client } from 'pg'
import { loadConfig } from '../shared/config.js'
import { createDbPool } from '../shared/db.js'
import { buildApp } from '../api/src/app.js'

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.')

const config = loadConfig()
const client = new Client({ connectionString: process.env.DATABASE_URL })
const pool = createDbPool(process.env.DATABASE_URL, 6)
const userId = randomUUID()
const unionId = `on_verify_quote_copy_${randomUUID()}`
const sessionId = `verify-quote-copy-${randomUUID()}`
const sourceQuoteId = randomUUID()
let copiedQuoteId: string | null = null
const requestKey = `copy-probe-${randomUUID()}`

try {
  await client.connect()
  await client.query(`INSERT INTO users (id, feishu_union_id, name, is_active) VALUES ($1, $2, 'quote-copy-idempotency-probe', true)`, [userId, unionId])
  await client.query(`INSERT INTO role_assignments (user_id, role_id) SELECT $1, id FROM roles WHERE code = 'sales'`, [userId])
  await client.query(`INSERT INTO auth_sessions (id, union_id, name, expires_at) VALUES ($1, $2, 'quote-copy-idempotency-probe', now() + interval '10 minutes')`, [sessionId, unionId])
  await client.query(`INSERT INTO quotes (id, status, owner_id, payload) VALUES ($1, 'business_confirmation', $2, $3)`, [sourceQuoteId, userId, { fields: { 产品描述: 'copy-probe', 材质: 'S925', 款式: '戒指', 客户名称: 'copy-probe' } }])

  const app = await buildApp(config, pool)
  try {
    const headers = { cookie: `${config.AUTH_SESSION_COOKIE}=${sessionId}`, 'Idempotency-Key': requestKey }
    const first = await app.inject({ method: 'POST', url: `/api/quotes/${sourceQuoteId}/copy`, headers })
    const replay = await app.inject({ method: 'POST', url: `/api/quotes/${sourceQuoteId}/copy`, headers })
    if (first.statusCode !== 200 || replay.statusCode !== 200) throw new Error(`unexpected copy responses: ${first.statusCode} ${first.body} | ${replay.statusCode} ${replay.body}`)
    const firstId = first.json().quote?.localId
    const replayId = replay.json().quote?.localId
    if (!firstId || firstId !== replayId) throw new Error(`copy replay returned different ids: ${first.body} | ${replay.body}`)
    copiedQuoteId = firstId
  } finally { await app.close() }

  const requestRows = await client.query<{ count: string }>('SELECT count(*)::text AS count FROM quote_copy_requests WHERE idempotency_key = $1 AND copied_quote_id = $2', [requestKey, copiedQuoteId])
  const copies = await client.query<{ count: string }>(`SELECT count(*)::text AS count FROM quotes q JOIN audit_logs a ON a.entity_id = q.id AND a.action = 'quote.copy' WHERE a.after_value->>'sourceQuoteId' = $1`, [sourceQuoteId])
  if (Number(requestRows.rows[0]?.count ?? 0) !== 1 || Number(copies.rows[0]?.count ?? 0) !== 1) throw new Error(`copy side effects were duplicated: ${JSON.stringify({ requestRows: requestRows.rows[0]?.count, copies: copies.rows[0]?.count })}`)
  console.info(JSON.stringify({ ok: true, sourceQuoteId, copiedQuoteId, requestKey, copies: Number(copies.rows[0]?.count ?? 0) }))
} finally {
  if (copiedQuoteId) {
    await client.query('DELETE FROM jobs WHERE payload->>\'quoteId\' = $1', [copiedQuoteId]).catch(() => undefined)
    await client.query('DELETE FROM outbox_messages WHERE aggregate_id = $1', [copiedQuoteId]).catch(() => undefined)
    await client.query('DELETE FROM notifications WHERE entity_id = $1', [copiedQuoteId]).catch(() => undefined)
    await client.query('DELETE FROM audit_logs WHERE entity_id = $1', [copiedQuoteId]).catch(() => undefined)
    await client.query('DELETE FROM quote_save_records WHERE quote_id = $1', [copiedQuoteId]).catch(() => undefined)
    await client.query('DELETE FROM quote_snapshots WHERE quote_id = $1', [copiedQuoteId]).catch(() => undefined)
    await client.query('DELETE FROM quote_detail_sets WHERE quote_id = $1', [copiedQuoteId]).catch(() => undefined)
    await client.query('DELETE FROM quote_copy_requests WHERE idempotency_key = $1', [requestKey]).catch(() => undefined)
    await client.query('DELETE FROM quotes WHERE id = $1', [copiedQuoteId]).catch(() => undefined)
  }
  await client.query('DELETE FROM quotes WHERE id = $1', [sourceQuoteId]).catch(() => undefined)
  await client.query('DELETE FROM auth_sessions WHERE id = $1', [sessionId]).catch(() => undefined)
  await client.query('DELETE FROM role_assignments WHERE user_id = $1', [userId]).catch(() => undefined)
  await client.query('DELETE FROM users WHERE id = $1', [userId]).catch(() => undefined)
  await client.end().catch(() => undefined)
  await pool.end().catch(() => undefined)
}
