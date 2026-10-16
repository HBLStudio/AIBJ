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
const unionId = `on_verify_sync_draft_${randomUUID()}`
const sessionId = `verify-sync-draft-${randomUUID()}`
const sourceQuoteId = randomUUID()
const targetQuoteId = randomUUID()
const idempotencyKey = `sync-draft-probe-${randomUUID()}`
let draftId = ''

try {
  await client.connect()
  await client.query(
    `INSERT INTO users (id, feishu_union_id, name, is_active)
     VALUES ($1, $2, 'sync-draft-concurrency-probe', true)`,
    [userId, unionId],
  )
  await client.query(
    `INSERT INTO role_assignments (user_id, role_id)
     SELECT $1, id FROM roles WHERE code = 'super_admin'`,
    [userId],
  )
  await client.query(
    `INSERT INTO auth_sessions (id, union_id, name, expires_at)
     VALUES ($1, $2, 'sync-draft-concurrency-probe', now() + interval '10 minutes')`,
    [sessionId, unionId],
  )
  const sourceFields = {
    产品描述: 'sync-draft-source',
    材质: 'S925',
    款式: '戒指',
    报价数量: '2',
    银价: '1.2',
  }
  const targetFields = { 产品描述: 'sync-draft-target', 材质: 'S925', 款式: '戒指', 报价数量: '1', 银价: '0.8' }
  const sourceRows = [
    { groupKey: '执抛费', unitPrice: '2', quantity: '1' },
    { groupKey: '链条明细', unitPrice: '9', quantity: '1' },
  ]
  const targetRows = [{ groupKey: '链条明细', unitPrice: '1', quantity: '1' }]
  await client.query(
    `INSERT INTO quotes (id, status, owner_id, payload)
     VALUES ($1, 'business_confirmation', $3, $4), ($2, 'business_confirmation', $3, $5)`,
    [sourceQuoteId, targetQuoteId, userId, { fields: sourceFields }, { fields: targetFields }],
  )
  await client.query(
    `INSERT INTO quote_detail_sets (quote_id, version, rows, updated_by) VALUES ($1, 1, $2, $3), ($4, 1, $5, $3)`,
    [sourceQuoteId, JSON.stringify(sourceRows), userId, targetQuoteId, JSON.stringify(targetRows)],
  )
  const app = await buildApp(config, pool)
  try {
    const headers = { cookie: `${config.AUTH_SESSION_COOKIE}=${sessionId}`, 'content-type': 'application/json', 'idempotency-key': idempotencyKey }
    const createResponses = await Promise.all([
      app.inject({ method: 'POST', url: `/api/quotes/${targetQuoteId}/sync-drafts`, headers, payload: { sourceRecordId: sourceQuoteId } }),
      app.inject({ method: 'POST', url: `/api/quotes/${targetQuoteId}/sync-drafts`, headers, payload: { sourceRecordId: sourceQuoteId } }),
    ])
    if (createResponses.some((response) => response.statusCode !== 200)) throw new Error(`unexpected concurrent draft creation responses: ${createResponses.map((response) => `${response.statusCode} ${response.body}`).join(' | ')}`)
    const createdIds = createResponses.map((response) => response.json().draftId)
    if (!createdIds[0] || createdIds[0] !== createdIds[1]) throw new Error(`concurrent draft creation returned different ids: ${createResponses.map((response) => response.body).join(' | ')}`)
    draftId = createdIds[0]
    const applyResponses = await Promise.all([
      app.inject({ method: 'POST', url: `/api/quotes/${targetQuoteId}/sync-drafts/apply`, headers, payload: { draftId } }),
      app.inject({ method: 'POST', url: `/api/quotes/${targetQuoteId}/sync-drafts/apply`, headers, payload: { draftId } }),
    ])
    const applyStatuses = applyResponses.map((response) => response.statusCode).sort((a, b) => a - b)
    if (applyStatuses[0] !== 200 || applyStatuses[1] !== 200) throw new Error(`unexpected concurrent apply responses: ${applyResponses.map((response) => `${response.statusCode} ${response.body}`).join(' | ')}`)
    if (applyResponses.some((response) => response.json().version !== 2 || response.json().applied !== true)) {
      throw new Error(`unexpected concurrent apply bodies: ${applyResponses.map((response) => response.body).join(' | ')}`)
    }
  } finally {
    await app.close()
  }

  const state = await client.query<{ version: string; silver_price: string; description: string; applied_at: string | null; request_count: string; draft_count: string; rows: Array<{ groupKey?: string; unitPrice?: string }> }>(
    `SELECT q.version::text, q.payload #>> '{fields,银价}' AS silver_price, q.payload #>> '{fields,产品描述}' AS description, d.applied_at,
            (SELECT count(*)::text FROM quote_sync_draft_requests WHERE idempotency_key = $3) AS request_count,
            (SELECT count(*)::text FROM quote_sync_drafts WHERE id = $2) AS draft_count,
            s.rows
     FROM quotes q
     JOIN quote_sync_drafts d ON d.target_quote_id = q.id
     JOIN quote_detail_sets s ON s.quote_id = q.id
     WHERE q.id = $1 AND d.id = $2`,
    [targetQuoteId, draftId, idempotencyKey],
  )
  const row = state.rows[0]
  const groupKeys = (Array.isArray(row?.rows) ? row.rows : []).map((item) => item.groupKey)
  const chainPrice = (Array.isArray(row?.rows) ? row.rows : []).find((item) => item.groupKey === '链条明细')?.unitPrice
  if (!row || Number(row.version) !== 2 || row.silver_price !== '0.8' || row.description !== 'sync-draft-target' || !row.applied_at || row.request_count !== '1' || row.draft_count !== '1' || !groupKeys.includes('执抛费') || chainPrice !== '1') {
    throw new Error(`sync draft state was not applied exactly once: ${JSON.stringify(row)}`)
  }
  const saves = await client.query<{ count: string }>("SELECT count(*)::text AS count FROM quote_save_records WHERE quote_id = $1 AND action = 'quote.sync.apply'", [targetQuoteId])
  const outbox = await client.query<{ count: string }>("SELECT count(*)::text AS count FROM outbox_messages WHERE aggregate_id = $1 AND topic = 'feishu.quote.product.update'", [targetQuoteId])
  const jobs = await client.query<{ count: string }>("SELECT count(*)::text AS count FROM jobs WHERE payload->>'quoteId' = $1 AND job_type = 'feishu.quote.product.update'", [targetQuoteId])
  const counts = { saveRecords: Number(saves.rows[0]?.count ?? 0), outbox: Number(outbox.rows[0]?.count ?? 0), jobs: Number(jobs.rows[0]?.count ?? 0) }
  if (counts.saveRecords !== 1 || counts.outbox !== 1 || counts.jobs !== 1) throw new Error(`sync draft side effects were duplicated: ${JSON.stringify(counts)}`)
  console.info(JSON.stringify({ ok: true, targetQuoteId, draftId, idempotencyKey, createStatuses: [200, 200], applyStatuses: [200, 200], finalVersion: Number(row.version), ...counts }))
} finally {
  await client.query('DELETE FROM jobs WHERE payload->>\'quoteId\' = $1', [targetQuoteId]).catch(() => undefined)
  await client.query('DELETE FROM outbox_messages WHERE aggregate_id = $1', [targetQuoteId]).catch(() => undefined)
  await client.query('DELETE FROM quote_save_records WHERE quote_id = $1', [targetQuoteId]).catch(() => undefined)
  await client.query('DELETE FROM quote_calculations WHERE quote_id = $1 OR quote_id = $2', [sourceQuoteId, targetQuoteId]).catch(() => undefined)
  await client.query('DELETE FROM quote_snapshots WHERE quote_id = $1 OR quote_id = $2', [sourceQuoteId, targetQuoteId]).catch(() => undefined)
  await client.query('DELETE FROM quote_detail_sets WHERE quote_id = $1 OR quote_id = $2', [sourceQuoteId, targetQuoteId]).catch(() => undefined)
  await client.query('DELETE FROM quote_sync_drafts WHERE id = $1', [draftId]).catch(() => undefined)
  await client.query('DELETE FROM quote_sync_draft_requests WHERE idempotency_key = $1', [idempotencyKey]).catch(() => undefined)
  await client.query('DELETE FROM auth_sessions WHERE id = $1', [sessionId]).catch(() => undefined)
  await client.query('DELETE FROM quotes WHERE id = $1 OR id = $2', [sourceQuoteId, targetQuoteId]).catch(() => undefined)
  await client.query('DELETE FROM role_assignments WHERE user_id = $1', [userId]).catch(() => undefined)
  await client.query('DELETE FROM users WHERE id = $1', [userId]).catch(() => undefined)
  await client.end().catch(() => undefined)
  await pool.end().catch(() => undefined)
}
