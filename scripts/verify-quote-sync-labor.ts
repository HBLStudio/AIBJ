import '../shared/load-env.js'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { Client, Pool } from 'pg'
import type { LightMyRequestResponse } from 'fastify'
import { buildApp } from '../api/src/app.js'
import { loadConfig } from '../shared/config.js'
import { calculateQuoteCost } from '../shared/quote-calculation.js'
import { verifySyncQuoteNotes } from './verify-sync-quote-notes.js'

// All fixtures, migrations and queued jobs stay in a disposable schema.
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required')
const schema = `aibj_sync_labor_probe_${randomUUID().replaceAll('-', '')}`
const admin = new Client({ connectionString: process.env.DATABASE_URL })
const pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${schema},public`, max: 6 })
const actorId = randomUUID()
const targetId = randomUUID()
const productionId = randomUUID()
const laborId = randomUUID()
const unionId = `on_sync_labor_${randomUUID()}`
const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'sync_probe' })
let app: Awaited<ReturnType<typeof buildApp>> | undefined
const targetFields = { 材质: 'S925', 款式: '戒指', 客户名称: '目标客户', 银价来源: 'manual', 银价: '14.5', 倒模重量: '2', 识别结果: JSON.stringify({ 倒模重量: '2' }), 报价数量: '3', 报价员: [{ union_id: unionId }] }
const sourceFields = { 材质: 'S925', 款式: '戒指', SKU: 'OTHER-QUOTER-SKU', 银价: '999', 倒模重量: '999' }
const sourceRows = [
  { id: 'source-polish', sourceType: 'custom', groupKey: '执抛费', unitPrice: '7', quantity: '1' },
  { id: 'source-casting', sourceType: 'custom', groupKey: '倒模费', unitPrice: '0.4', quantity: '999', subtotal: '450', note: '手工倒模费' },
]
const headers = { cookie: 'sync_probe=sync-labor-session', 'idempotency-key': 'labor-snapshot-key' }

try {
  await admin.connect()
  await admin.query(`CREATE SCHEMA "${schema}"`)
  const names = (await readdir('db/migrations')).filter((name) => name.endsWith('.sql')).sort()
  for (const name of names) await pool.query(await readFile(`db/migrations/${name}`, 'utf8'))
  await pool.query("INSERT INTO users (id, feishu_union_id, name) VALUES ($1, $2, 'labor sync probe')", [actorId, unionId])
  await pool.query("INSERT INTO role_assignments (user_id, role_id) SELECT $1, id FROM roles WHERE code = 'quoter'", [actorId])
  await pool.query("INSERT INTO auth_sessions (id, union_id, name, expires_at) VALUES ('sync-labor-session', $1, 'probe', now() + interval '10 minutes')", [unionId])
  await pool.query("INSERT INTO quotes (id, status, payload) VALUES ($1, 'quote_review', $2)", [targetId, { fields: targetFields }])
  await pool.query("INSERT INTO production_quotes (id, source_base_token, source_table_id, feishu_record_id, labor_status, effective_quoter_union_id, payload) VALUES ($1, 'probe', 'probe', 'rec-labor-source', '报价处理', 'on_other_quoter', $2)", [productionId, { fields: sourceFields }])
  await pool.query('INSERT INTO labor_fee_confirmations (id, production_quote_id, final_amount) VALUES ($1, $2, 99999)', [laborId, productionId])
  await pool.query('INSERT INTO labor_detail_sets (labor_fee_confirmation_id, rows) VALUES ($1, $2)', [laborId, JSON.stringify(sourceRows)])
  app = await buildApp(config, pool)
  const create = (payload: Record<string, unknown>, requestHeaders = headers) => app!.inject({ method: 'POST', url: `/api/quotes/${targetId}/sync-drafts`, headers: requestHeaders, payload })
  const payload = { sourceRecordId: 'rec-labor-source', sourceType: 'labor' }

  for (const status of ['报价处理', '老板审核', '审核通过', '退回报价', '退回跟单']) {
    await pool.query('UPDATE production_quotes SET labor_status = $2 WHERE id = $1', [productionId, status])
    const response: LightMyRequestResponse = await app.inject({ method: 'GET', url: `/api/quotes/${targetId}/sync-candidates?sourceType=labor&query=OTHER-QUOTER`, headers })
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(response.json().candidates[0]?.recordId, 'rec-labor-source')
    assert.equal(response.json().candidates[0]?.status, status)
  }
  const created = await create(payload)
  assert.equal(created.statusCode, 200, created.body)
  const preview = created.json()
  assert.equal(preview.source.type, 'labor')
  assert.equal(preview.source.customer, sourceFields.SKU)
  assert.equal(preview.product.customer, targetFields.客户名称)
  assert.equal(preview.product.castingWeight, '999')
  assert.equal(preview.rows.find((row: { groupKey: string }) => row.groupKey === '倒模费')?.subtotal, '450')
  assert.equal(preview.pricing.silverPrice, '14.5')
  assert.equal(preview.rows.find((row: { groupKey: string }) => row.groupKey === '执抛费')?.unitPrice, '7')
  assert.equal((await pool.query('SELECT version FROM quotes WHERE id = $1', [targetId])).rows[0].version, '1')
  const stored = (await pool.query('SELECT * FROM quote_sync_drafts WHERE id = $1', [preview.draftId])).rows[0]
  assert.equal(stored.source_quote_id, null)
  assert.equal(stored.source_labor_id, laborId)

  // Updating the source must not change either the draft or an idempotent replay.
  await pool.query('UPDATE labor_detail_sets SET rows = $2 WHERE labor_fee_confirmation_id = $1', [laborId, JSON.stringify([{ ...sourceRows[0], unitPrice: '88' }])])
  const replay = await create(payload)
  assert.equal(replay.statusCode, 200, replay.body)
  assert.equal(replay.json().draftId, preview.draftId)
  assert.equal(replay.json().rows.find((row: { groupKey: string }) => row.groupKey === '执抛费')?.unitPrice, '7')
  const concurrent = await Promise.all([create(payload), create(payload)])
  for (const response of concurrent) {
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(response.json().draftId, preview.draftId)
  }
  const freshHeaders = { ...headers, 'idempotency-key': 'concurrent-first-create' }
  const fresh = await Promise.all([create(payload, freshHeaders), create(payload, freshHeaders)])
  for (const response of fresh) assert.equal(response.statusCode, 200, response.body)
  assert.equal(fresh[0].json().draftId, fresh[1].json().draftId)
  const reused = await create({ sourceType: 'quote', sourceRecordId: targetId })
  assert.equal(reused.statusCode, 409, reused.body)
  assert.equal(reused.json().error, 'sync_draft_creation_idempotency_key_reused')

  // Recalculate from current target fields, including a changed price.
  const currentFields = { ...targetFields, 银价: '20' }
  await pool.query('UPDATE quotes SET payload = $2 WHERE id = $1', [targetId, { fields: currentFields }])
  const apply = () => app!.inject({ method: 'POST', url: `/api/quotes/${targetId}/sync-drafts/apply`, headers, payload: { draftId: preview.draftId } })
  const applied = await apply()
  assert.equal(applied.statusCode, 200, applied.body)
  const saved = (await pool.query('SELECT payload, final_amount, version FROM quotes WHERE id = $1', [targetId])).rows[0]
  const details = (await pool.query('SELECT rows FROM quote_detail_sets WHERE quote_id = $1', [targetId])).rows[0].rows
  assert.equal(saved.payload.fields.银价, '20')
  assert.equal(saved.payload.fields.倒模重量, '999')
  assert.equal(details.find((row: { groupKey: string }) => row.groupKey === '倒模费')?.subtotal, '450')
  assert.equal(saved.payload.fields.客户名称, '目标客户')
  assert.equal(details.find((row: { groupKey: string }) => row.groupKey === '执抛费')?.unitPrice, '7')
  assert.equal(saved.final_amount, calculateQuoteCost('S925', saved.payload.fields, details).result.toFixed(2))
  assert.notEqual(saved.final_amount, '99999.00')
  const reapplied = await apply()
  assert.equal(reapplied.statusCode, 200, reapplied.body)
  assert.equal(reapplied.json().version, applied.json().version)
  const audit = (await pool.query("SELECT after_value FROM quote_save_records WHERE quote_id = $1 AND action = 'quote.sync.apply'", [targetId])).rows
  assert.equal(audit.length, 1)
  assert.equal(audit[0].after_value.sourceType, 'labor')
  assert.equal(audit[0].after_value.sourceLaborId, laborId)

  await pool.query('UPDATE labor_detail_sets SET rows = $2 WHERE labor_fee_confirmation_id = $1', [laborId, '[]'])
  const empty = await create(payload, { ...headers, 'idempotency-key': 'empty-source' })
  assert.equal(empty.statusCode, 409, empty.body)
  assert.equal(empty.json().error, 'sync_source_details_empty')
  const emptyReplay = await create(payload)
  assert.equal(emptyReplay.statusCode, 200, emptyReplay.body)
  assert.equal(emptyReplay.json().draftId, preview.draftId)
  await pool.query('UPDATE labor_detail_sets SET rows = $2 WHERE labor_fee_confirmation_id = $1', [laborId, JSON.stringify([{ id: 'casting-only', sourceType: 'custom', groupKey: '倒模费', unitPrice: '0.4', quantity: '999', subtotal: '450' }])])
  const castingOnly = await create(payload, { ...headers, 'idempotency-key': 'casting-only' })
  assert.equal(castingOnly.statusCode, 200, castingOnly.body)
  assert.equal(castingOnly.json().rows.find((row: { groupKey: string }) => row.groupKey === '倒模费')?.subtotal, '450')
  await pool.query('UPDATE labor_detail_sets SET rows = $2 WHERE labor_fee_confirmation_id = $1', [laborId, JSON.stringify(sourceRows)])
  await pool.query('UPDATE production_quotes SET payload = $2 WHERE id = $1', [productionId, { fields: { ...sourceFields, 款式: '耳钉' } }])
  const mismatch = await create(payload, { ...headers, 'idempotency-key': 'mismatched-source' })
  assert.equal(mismatch.statusCode, 409, mismatch.body)
  assert.equal(mismatch.json().error, 'sync_material_style_mismatch')
  const invalid = await create({ ...payload, sourceType: 'invalid' })
  assert.equal(invalid.statusCode, 400)
  const unauthenticated = await create(payload, { cookie: '', 'idempotency-key': 'not-authenticated' })
  assert.equal(unauthenticated.statusCode, 401)

  // Empty independent details show the related quote on the labor page as well.
  await pool.query('UPDATE labor_detail_sets SET rows = $2 WHERE labor_fee_confirmation_id = $1', [laborId, '[]'])
  await pool.query('UPDATE production_quotes SET payload = $2 WHERE id = $1', [productionId, { fields: { ...sourceFields, 关联报价ID: targetId } }])
  const fallback = await create(payload, { ...headers, 'idempotency-key': 'displayed-related-details' })
  assert.equal(fallback.statusCode, 200, fallback.body)
  assert.equal(fallback.json().rows.find((row: { groupKey: string }) => row.groupKey === '执抛费')?.unitPrice, '7')

  await verifySyncQuoteNotes(pool, app, actorId, unionId)

  // Broad source visibility does not broaden target writes or sales permissions.
  await pool.query('INSERT INTO quote_quoter_access (quote_id, quoter_union_id, can_write) VALUES ($1, $2, false)', [targetId, unionId])
  await pool.query('UPDATE quotes SET payload = $2 WHERE id = $1', [targetId, { fields: { ...currentFields, 报价员: [{ union_id: 'on_other_quoter' }] } }])
  const readOnly = await create(payload, { ...headers, 'idempotency-key': 'read-only-target' })
  assert.equal(readOnly.statusCode, 403, readOnly.body)
  const readOnlyApply = await app.inject({ method: 'POST', url: `/api/quotes/${targetId}/sync-drafts/apply`, headers, payload: { draftId: fresh[0].json().draftId } })
  assert.equal(readOnlyApply.statusCode, 403, readOnlyApply.body)
  assert.equal((await pool.query('SELECT applied_at FROM quote_sync_drafts WHERE id = $1', [fresh[0].json().draftId])).rows[0].applied_at, null)
  await pool.query('DELETE FROM role_assignments WHERE user_id = $1', [actorId])
  await pool.query("INSERT INTO role_assignments (user_id, role_id) SELECT $1, id FROM roles WHERE code = 'sales'", [actorId])
  assert.equal((await create(payload)).statusCode, 403)
  assert.equal((await app.inject({ method: 'GET', url: `/api/quotes/${targetId}/sync-candidates?sourceType=labor`, headers })).statusCode, 403)
  console.info(JSON.stringify({ ok: true, migrations: names.length, checks: ['all-quoters/all-statuses', 'typed-snapshot', 'target-pricing', 'replay-after-source-empty', 'concurrent-create/replay', 'cross-domain-key-reuse', 'apply-once', 'audit', 'empty/casting-only/mismatch', 'related-details-fallback', 'target/sales/auth-permissions'] }))
} finally {
  await app?.close()
  await pool.end()
  await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => undefined)
  await admin.end()
}
