import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { handleJob, type Job } from './job-handlers.js'

const quoteId = '11111111-1111-4111-8111-111111111111'
const config = loadConfig({
  NODE_ENV: 'test', FEISHU_APP_ID: 'outbound-test', FEISHU_APP_SECRET: 'test-secret',
  FEISHU_LABOR_CONTRACT_BASE_TOKEN: 'base-test', FEISHU_NEW_QUOTE_TABLE_ID: 'table-test',
})
const job: Job = {
  id: 'job-old', job_type: 'feishu.new_quote.update', attempts: 2, max_attempts: 5,
  payload: { productionQuoteId: quoteId, recordId: 'rec-test', laborId: 'labor-test', outboxId: 'outbox-old', fields: { 工费: 10 } },
}

function fixture(t: TestContext, options: {
  pending?: boolean
  deleted?: boolean
  changeDuringSend?: boolean
  failRemote?: boolean
  timeoutRemote?: boolean
  failUnlock?: boolean
} = {}) {
  const state = {
    fields: { 工费: 20, 给供应商的版费: 8 } as Record<string, unknown>,
    syncStatus: 'pending', completed: false, locked: false, released: false, discarded: false,
  }
  const sent: Array<Record<string, unknown>> = []
  const query = async (sql: string) => {
    if (sql.includes('pg_advisory_unlock')) {
      if (options.failUnlock) throw new Error('unlock_failed')
      state.locked = false
    } else if (sql.includes('pg_advisory_lock')) state.locked = true
    else if (sql.startsWith('SELECT') && sql.includes('FROM production_quotes')) {
      return { rows: [{ id: quoteId, payload: { fields: { ...state.fields } }, deleted_at: options.deleted ? new Date() : null }], rowCount: 1 }
    } else if (sql.startsWith('SELECT') && sql.includes('outbox_messages')) {
      return { rows: [{ pending: options.pending === true }], rowCount: 1 }
    } else if (sql.includes('UPDATE outbox_messages')) state.completed = true
    else if (sql.includes("SET sync_status = 'synced'")) state.syncStatus = 'synced'
    return { rows: [], rowCount: 1 }
  }
  const client = { query, release: (discard?: boolean) => { state.released = true; state.discarded = Boolean(discard) } }
  const pool = { query, connect: async () => client } as unknown as Pool
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes('/auth/v3/tenant_access_token/internal')) {
      return new Response(JSON.stringify({ tenant_access_token: 'synthetic-outbound-token' }))
    }
    assert.equal(new URL(String(input)).searchParams.get('user_id_type'), 'union_id')
    assert.equal(init?.method, 'PUT')
    if (options.timeoutRemote) throw new DOMException('Synthetic remote timeout', 'TimeoutError')
    if (options.failRemote) return new Response(JSON.stringify({ code: 1255000, msg: 'synthetic remote failure' }))
    const fields = JSON.parse(String(init?.body)).fields as Record<string, unknown>
    sent.push(fields)
    if (options.changeDuringSend) state.fields.工费 = 30
    return new Response(JSON.stringify({ code: 0, data: { record: { record_id: 'rec-test', fields } } }))
  })
  return { pool, state, sent }
}

test('retry sends the latest locally saved value instead of the older job snapshot', async (t) => {
  const { pool, sent, state } = fixture(t)
  await handleJob(pool, config, job, { info() {} })
  assert.deepEqual(sent, [{ 工费: 20 }])
  assert.equal(state.completed, true)
  assert.equal(state.syncStatus, 'synced')
  assert.equal(state.released, true)
  assert.equal(state.locked, false)
})

test('one successful field update keeps pending while another update remains undelivered', async (t) => {
  const { pool, state, sent } = fixture(t, { pending: true })
  await handleJob(pool, config, job, { info() {} })
  assert.equal(state.syncStatus, 'pending')
  assert.equal(state.completed, true)
  assert.deepEqual(sent, [{ 工费: 20 }])
})

test('a local edit during remote delivery stays pending and retries the newer value', async (t) => {
  const { pool, state } = fixture(t, { changeDuringSend: true })
  await assert.rejects(handleJob(pool, config, job, { info() {} }), /new_quote_changed_during_sync/)
  assert.equal(state.syncStatus, 'pending')
  assert.equal(state.completed, false)
  assert.equal(state.released, true)
})

test('deleted local records never replay a stale external update', async (t) => {
  const { pool, state, sent } = fixture(t, { deleted: true })
  await assert.rejects(handleJob(pool, config, job, { info() {} }), /new_quote_update_record_not_found/)
  assert.deepEqual(sent, [])
  assert.equal(state.completed, false)
})

test('remote failure leaves the outbox and local state pending and releases its connection', async (t) => {
  const { pool, state } = fixture(t, { failRemote: true })
  await assert.rejects(handleJob(pool, config, job, { info() {} }))
  assert.equal(state.completed, false)
  assert.equal(state.syncStatus, 'pending')
  assert.equal(state.released, true)
  assert.equal(state.locked, false)
})

test('a connection whose record lock cannot be released is discarded', async (t) => {
  const { pool, state } = fixture(t, { failUnlock: true })
  await handleJob(pool, config, job, { info() {} })
  assert.equal(state.discarded, true)
})

test('a remote timeout preserves pending state and releases the record lock for retry', async (t) => {
  const { pool, state } = fixture(t, { timeoutRemote: true })
  await assert.rejects(handleJob(pool, config, job, { info() {} }), { name: 'TimeoutError' })
  assert.equal(state.syncStatus, 'pending')
  assert.equal(state.completed, false)
  assert.equal(state.released, true)
  assert.equal(state.locked, false)
})
