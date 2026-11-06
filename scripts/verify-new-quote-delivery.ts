import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { Pool } from 'pg'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { loadConfig } from '../shared/config.js'

// No load-env or DATABASE_URL fallback: this probe writes synthetic data only.
if (process.env.AIBJ_TEST_MODE !== '1' || process.env.NODE_ENV !== 'test') throw new Error('Test mode is required')
const connectionString = process.env.TEST_DATABASE_URL
if (!connectionString) throw new Error('TEST_DATABASE_URL is required')
const target = new URL(connectionString)
if (!['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) || !/test/i.test(target.pathname)) {
  throw new Error('TEST_DATABASE_URL must identify a local disposable test database')
}
const { handleNewQuoteUpdate } = await import('../worker/src/new-quote-update.js')
const { syncNewQuoteFromFeishu } = await import('../api/src/new-quote-sync.js')
const { insertNewQuoteFieldUpdate } = await import('../api/src/labor-outbox.js')
const { registerLaborLinkQuoteRoutes } = await import('../api/src/labor-link-quote.js')
const probe = `delivery-probe-${randomUUID()}`
const pool = new Pool({ connectionString, max: 10, application_name: probe, statement_timeout: 10_000 })
const config = loadConfig({
  NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'delivery_probe',
  FEISHU_APP_ID: probe, FEISHU_APP_SECRET: 'synthetic-test-secret',
  FEISHU_LABOR_CONTRACT_BASE_TOKEN: probe, FEISHU_NEW_QUOTE_TABLE_ID: 'test-table',
})
const quoteId = randomUUID()
const laborId = randomUUID()
const recordId = `rec-${randomUUID()}`
const app = Fastify()
const remote: Record<string, unknown> = { 确认工费状态: '报价处理', 合同状态: '未下发', 工费: 1 }
const sent: Array<Record<string, unknown>> = []
const events: string[] = []
let beforePut: (() => Promise<void>) | undefined
let failPut = false
let active = 0
let maxActive = 0
const originalFetch = globalThis.fetch
globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input))
  assert.equal(url.hostname, 'open.feishu.cn')
  if (url.pathname.includes('/auth/v3/tenant_access_token/internal')) {
    return new Response(JSON.stringify({ tenant_access_token: 'synthetic-delivery-token' }))
  }
  assert.equal(url.searchParams.get('user_id_type'), 'union_id')
  assert.ok(url.pathname.endsWith(`/records/${recordId}`), 'Unexpected external resource')
  if (init?.method === 'PUT') {
    active++
    maxActive = Math.max(maxActive, active)
    try {
      await beforePut?.()
      if (failPut) return new Response(JSON.stringify({ code: 1255000, msg: 'probe remote failure' }))
      const fields = JSON.parse(String(init.body)).fields
      sent.push(fields)
      Object.assign(remote, fields)
      events.push('PUT')
    } finally { active-- }
  } else {
    assert.equal(active, 0, 'Inbound read overlapped an unfinished outbound write')
    events.push('GET')
  }
  return new Response(JSON.stringify({ code: 0, data: { record: { record_id: recordId, fields: { ...remote } } } }))
}

async function status() {
  const result = await pool.query(
    `SELECT pq.sync_status AS parent, l.sync_status AS labor, c.sync_status AS contract,
            pq.payload->'fields' AS fields FROM production_quotes pq
       JOIN labor_fee_confirmations l ON l.production_quote_id = pq.id
       JOIN supplier_contracts c ON c.production_quote_id = pq.id WHERE pq.id = $1`, [quoteId],
  )
  return result.rows[0]
}

async function change(fields: Record<string, unknown>) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(
      `UPDATE production_quotes SET payload = jsonb_set(payload, '{fields}', payload->'fields' || $2::jsonb),
       sync_status = 'pending' WHERE id = $1`, [quoteId, JSON.stringify(fields)],
    )
    await client.query("UPDATE labor_fee_confirmations SET sync_status = 'pending' WHERE id = $1", [laborId])
    await client.query("UPDATE supplier_contracts SET sync_status = 'pending' WHERE production_quote_id = $1", [quoteId])
    const outboxId = await insertNewQuoteFieldUpdate(client, {
      productionQuoteId: quoteId, laborId, recordId, fields, idempotencyKey: `${probe}:${randomUUID()}`,
    })
    const job = (await client.query("SELECT id, payload FROM jobs WHERE payload->>'outboxId' = $1", [outboxId])).rows[0]
    await client.query('COMMIT')
    return job as { id: string; payload: Record<string, unknown> }
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally { client.release() }
}
const deliver = (job: { id: string; payload: Record<string, unknown> }) => handleNewQuoteUpdate(pool, config, job.id, job.payload)
const gate = () => {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}

try {
  await pool.query(
    `INSERT INTO production_quotes (id, source_base_token, source_table_id, feishu_record_id, labor_status, contract_status, payload)
     VALUES ($1, $2, 'test-table', $3, '报价处理', '未下发', '{"fields":{}}')`, [quoteId, probe, recordId],
  )
  await pool.query('INSERT INTO labor_fee_confirmations (id, production_quote_id) VALUES ($1, $2)', [laborId, quoteId])
  await pool.query("INSERT INTO supplier_contracts (production_quote_id, supplier_name) VALUES ($1, '')", [quoteId])

  const old = await change({ 工费: 10 })
  const newer = await change({ 工费: 20 })
  const plate = await change({ 给供应商的版费: 8 })
  await deliver(newer)
  assert.equal((await status()).parent, 'pending')
  await deliver(old)
  assert.deepEqual(sent.slice(0, 2), [{ 工费: 20 }, { 工费: 20 }])
  assert.equal((await status()).labor, 'pending')
  await deliver(plate)
  assert.equal(remote.给供应商的版费, 8)
  assert.deepEqual(Object.values(await status()).slice(0, 3), ['synced', 'synced', 'synced'])
  console.log('PASS reordered retry sends latest values; different fields survive; all pending changes gate synced')

  const racing = await change({ 工费: 30 })
  let newest: Awaited<ReturnType<typeof change>> | undefined
  beforePut = async () => { newest = await change({ 工费: 31 }) }
  await assert.rejects(deliver(racing), /new_quote_changed_during_sync/)
  beforePut = undefined
  assert.equal((await status()).parent, 'pending')
  assert.equal((await pool.query("SELECT status FROM outbox_messages WHERE id = $1", [racing.payload.outboxId])).rows[0].status, 'pending')
  await deliver(racing)
  await deliver(newest!)
  assert.equal(remote.工费, 31)
  console.log('PASS local save during remote PUT preserves pending and retries the new value')

  const first = await change({ 工费: 40 })
  const second = await change({ 工费: 41 })
  const entered = gate()
  const release = gate()
  beforePut = async () => { entered.resolve(); await release.promise }
  const firstDelivery = deliver(first)
  await entered.promise
  const secondDelivery = deliver(second)
  const inbound = syncNewQuoteFromFeishu(pool, config, recordId)
  // Observe actual PostgreSQL lock waits, rather than assuming timing from sleeps.
  let waiters = 0
  try {
    for (let attempt = 0; attempt < 80; attempt++) {
      waiters = Number((await pool.query(
        "SELECT count(*) FROM pg_stat_activity WHERE application_name = $1 AND wait_event = 'advisory'", [probe],
      )).rows[0].count)
      if (waiters >= 2) break
      await delay(25)
    }
    assert.equal(waiters, 2, 'Both outbound and inbound must wait for the record lock')
  } finally {
    beforePut = undefined
    release.resolve()
  }
  await Promise.all([firstDelivery, secondDelivery, inbound])
  assert.equal(maxActive, 1)
  assert.equal((await status()).fields.工费, 41)
  assert.equal(remote.工费, 41)
  console.log('PASS real advisory locks serialize two outbound jobs and inbound fetch/apply')

  // Execute the exporter's actual lock declaration against PostgreSQL while the
  // real delivery handler holds its parent row. Reversing this order deadlocks.
  const exportSource = readFileSync(new URL('../api/src/contract-export.ts', import.meta.url), 'utf8')
  const exportLock = exportSource.match(/FOR UPDATE OF [a-z, ]+/)?.[0]?.trim()
  assert.ok(exportLock, 'Contract export row lock must remain covered by this probe')
  const contractJob = await change({ 工费: 45 })
  const parentHeld = gate()
  const finishDelivery = gate()
  const deliveryPool = {
    connect: async () => {
      const client = await pool.connect()
      return {
        query: async (sql: string, params?: unknown[]) => {
          const result = await client.query(sql, params)
          if (sql.includes('FROM production_quotes') && sql.includes('FOR UPDATE')) {
            parentHeld.resolve()
            await finishDelivery.promise
          }
          return result
        },
        release: (discard?: boolean) => client.release(discard),
      }
    },
  } as unknown as Pool
  const contractDelivery = handleNewQuoteUpdate(deliveryPool, config, contractJob.id, contractJob.payload).then(() => null, (error: unknown) => error)
  await parentHeld.promise
  const exporting = await pool.connect()
  let exportRead: Promise<unknown> | undefined
  let deliveryError: unknown
  let exportError: unknown
  try {
    await exporting.query('BEGIN')
    const pid = (await exporting.query('SELECT pg_backend_pid() AS pid')).rows[0].pid
    exportRead = exporting.query(
      `SELECT c.id, pq.id FROM supplier_contracts c JOIN production_quotes pq ON pq.id = c.production_quote_id
        WHERE pq.id = $1 ${exportLock}`, [quoteId],
    ).then(() => null, (error: unknown) => error)
    let waiting = false
    for (let attempt = 0; attempt < 80; attempt++) {
      waiting = (await pool.query('SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1', [pid])).rows[0]?.wait_event_type === 'Lock'
      if (waiting) break
      await delay(25)
    }
    assert.equal(waiting, true, 'Export must be waiting on the parent held by delivery')
    finishDelivery.resolve()
    deliveryError = await contractDelivery
    exportError = await exportRead
  } finally {
    finishDelivery.resolve()
    await exporting.query('ROLLBACK')
    exporting.release()
  }
  assert.equal(deliveryError, null, 'Delivery must not deadlock with contract export')
  assert.equal(exportError, null, 'Contract export must not deadlock with delivery')
  console.log('PASS actual delivery and contract export lock declaration complete without deadlock')

  const failed = await change({ 工费: 50 })
  failPut = true
  await assert.rejects(deliver(failed))
  failPut = false
  assert.equal((await status()).parent, 'pending')
  await deliver(failed)
  const deleted = await change({ 工费: 60 })
  await pool.query('UPDATE production_quotes SET deleted_at = now() WHERE id = $1', [quoteId])
  const writesBefore = sent.length
  await assert.rejects(deliver(deleted), /new_quote_update_record_not_found/)
  assert.equal(sent.length, writesBefore)
  console.log('PASS external failure remains retryable; deleted local record makes no remote write')

  // Exercise the actual authenticated route and PostgreSQL uniqueness constraints.
  const actorId = randomUUID()
  const actorUnionId = `on-${randomUUID()}`
  const sessionId = randomUUID()
  const linkQuoteId = randomUUID()
  const linkLaborId = randomUUID()
  await pool.query("INSERT INTO users (id, feishu_union_id, name) VALUES ($1, $2, 'link probe')", [actorId, actorUnionId])
  await pool.query("INSERT INTO role_assignments (user_id, role_id) SELECT $1, id FROM roles WHERE code = 'quoter'", [actorId])
  await pool.query(
    "INSERT INTO auth_sessions (id, union_id, name, expires_at) VALUES ($1, $2, 'link probe', now() + interval '10 minutes')",
    [sessionId, actorUnionId],
  )
  await pool.query(
    `INSERT INTO production_quotes (id, source_base_token, source_table_id, feishu_record_id,
      labor_status, effective_quoter_union_id, payload)
     VALUES ($1, $2, 'test-table', $3, '报价处理', $4, '{"fields":{}}')`,
    [linkQuoteId, probe, `rec-${randomUUID()}`, actorUnionId],
  )
  await pool.query('INSERT INTO labor_fee_confirmations (id, production_quote_id) VALUES ($1, $2)', [linkLaborId, linkQuoteId])
  const a = `rec-A-${randomUUID()}`
  const b = `rec-B-${randomUUID()}`
  for (const id of [a, b]) await pool.query('INSERT INTO quotes (feishu_record_id) VALUES ($1)', [id])
  await app.register(cookie)
  registerLaborLinkQuoteRoutes(app, config, pool)
  for (const id of [a, b, a, a]) {
    const response = await app.inject({
      method: 'POST', url: `/api/labor-fee-confirmations/${linkLaborId}/related-quote`,
      headers: { cookie: `delivery_probe=${sessionId}` }, payload: { quoteRecordId: id },
    })
    assert.equal(response.statusCode, 200, response.body)
  }
  const linkJobs = await pool.query("SELECT payload FROM jobs WHERE job_type = 'feishu.new_quote.update' AND payload->>'laborId' = $1", [linkLaborId])
  assert.equal(linkJobs.rowCount, 3)
  assert.equal(new Set(linkJobs.rows.map((row) => row.payload.outboxId)).size, 3)
  assert.equal(Number((await pool.query('SELECT version FROM labor_fee_confirmations WHERE id = $1', [linkLaborId])).rows[0].version), 4)
  console.log('PASS A → B → A creates three durable jobs; repeated A is a no-op')
  console.log(JSON.stringify({ probe, quoteId, laborId, linkLaborId, requests: events.length }))
} finally {
  globalThis.fetch = originalFetch
  await app.close()
  await pool.end()
}
