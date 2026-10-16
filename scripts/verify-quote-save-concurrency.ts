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
const unionId = `on_verify_quote_save_${randomUUID()}`
const sessionId = `verify-quote-save-${randomUUID()}`
const quoteId = randomUUID()

try {
  await client.connect()
  await client.query(
    `INSERT INTO users (id, feishu_union_id, name, is_active)
     VALUES ($1, $2, 'quote-save-concurrency-probe', true)`,
    [userId, unionId],
  )
  await client.query(
    `INSERT INTO role_assignments (user_id, role_id)
     SELECT $1, id FROM roles WHERE code = 'super_admin'`,
    [userId],
  )
  await client.query(
    `INSERT INTO auth_sessions (id, union_id, name, expires_at)
     VALUES ($1, $2, 'quote-save-concurrency-probe', now() + interval '10 minutes')`,
    [sessionId, unionId],
  )
  await client.query(
    `INSERT INTO quotes (id, status, owner_id, payload)
     VALUES ($1, 'business_confirmation', $2, $3)`,
    [quoteId, userId, { fields: { 产品描述: 'aibj-quote-save-concurrency', 材质: 'S925', 款式: '戒指', 报价数量: '1' } }],
  )

  const app = await buildApp(config, pool)
  try {
    const [quantityResponse, silverResponse] = await Promise.all([
      app.inject({
        method: 'PUT',
        url: `/api/quotes/${quoteId}/pricing-inputs`,
        headers: { cookie: `${config.AUTH_SESSION_COOKIE}=${sessionId}` },
        payload: { quoteQuantity: '2' },
      }),
      app.inject({
        method: 'PUT',
        url: `/api/quotes/${quoteId}/pricing-inputs`,
        headers: { cookie: `${config.AUTH_SESSION_COOKIE}=${sessionId}` },
        payload: { silverPrice: '1.2' },
      }),
    ])
    if (quantityResponse.statusCode !== 200 || silverResponse.statusCode !== 200) {
      throw new Error(`concurrent pricing saves returned ${quantityResponse.statusCode}/${silverResponse.statusCode}`)
    }
  } finally {
    await app.close()
  }

  const final = await client.query<{ version: string; quantity: string; silver_price: string }>(
    `SELECT version::text,
            payload #>> '{fields,报价数量}' AS quantity,
            payload #>> '{fields,银价}' AS silver_price
     FROM quotes WHERE id = $1`,
    [quoteId],
  )
  const row = final.rows[0]
  if (!row || Number(row.version) !== 3 || row.quantity !== '2' || row.silver_price !== '1.2') {
    throw new Error(`concurrent pricing save lost an update: ${JSON.stringify(row)}`)
  }
  const saves = await client.query<{ count: string }>('SELECT count(*)::text AS count FROM quote_save_records WHERE quote_id = $1', [quoteId])
  if (Number(saves.rows[0]?.count ?? 0) !== 2) throw new Error('concurrent pricing save did not create two save records')
  console.info(JSON.stringify({ ok: true, quoteId, finalVersion: Number(row.version), quantity: row.quantity, silverPrice: row.silver_price, saveRecords: Number(saves.rows[0]!.count) }))
} finally {
  await client.query('DELETE FROM jobs WHERE payload->>\'quoteId\' = $1', [quoteId]).catch(() => undefined)
  await client.query('DELETE FROM outbox_messages WHERE aggregate_id = $1', [quoteId]).catch(() => undefined)
  await client.query('DELETE FROM feishu_record_links WHERE entity_id = $1', [quoteId]).catch(() => undefined)
  await client.query('DELETE FROM quote_calculations WHERE quote_id = $1', [quoteId]).catch(() => undefined)
  await client.query('DELETE FROM quote_snapshots WHERE quote_id = $1', [quoteId]).catch(() => undefined)
  await client.query('DELETE FROM quote_reference_selections WHERE quote_id = $1', [quoteId]).catch(() => undefined)
  await client.query('DELETE FROM auth_sessions WHERE id = $1', [sessionId]).catch(() => undefined)
  await client.query('DELETE FROM quotes WHERE id = $1', [quoteId]).catch(() => undefined)
  await client.query('DELETE FROM role_assignments WHERE user_id = $1', [userId]).catch(() => undefined)
  await client.query('DELETE FROM users WHERE id = $1', [userId]).catch(() => undefined)
  await client.end().catch(() => undefined)
  await pool.end().catch(() => undefined)
}
