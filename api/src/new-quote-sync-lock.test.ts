import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { syncNewQuoteFromFeishu } from './new-quote-sync.js'

test('inbound reads Feishu while holding the same record lock used by outbound delivery', async (t) => {
  let locked = false
  let remoteReadWasLocked = false
  let released = false
  const client = {
    query: async (sql: string) => {
      if (sql.includes('pg_advisory_unlock')) locked = false
      else if (sql.includes('pg_advisory_lock')) locked = true
      else if (sql.includes('FROM production_quotes')) throw new Error('stop_after_record_read')
      return { rows: [] }
    },
    release: () => { released = true },
  }
  t.mock.method(globalThis, 'fetch', async (input: Parameters<typeof fetch>[0]) => {
    if (String(input).includes('/auth/v3/tenant_access_token/internal')) {
      return new Response(JSON.stringify({ tenant_access_token: 'synthetic-inbound-token' }))
    }
    remoteReadWasLocked = locked
    assert.match(String(input), /\/records\/batch_get\?/)
    return new Response(JSON.stringify({ code: 0, data: { records: [{ record_id: 'record-lock', fields: {} }] } }))
  })
  const config = loadConfig({
    NODE_ENV: 'test', FEISHU_APP_ID: 'inbound-lock-test', FEISHU_APP_SECRET: 'test-secret',
    FEISHU_LABOR_CONTRACT_BASE_TOKEN: 'base-test', FEISHU_NEW_QUOTE_TABLE_ID: 'table-test',
  })
  await assert.rejects(syncNewQuoteFromFeishu({ connect: async () => client } as unknown as Pool, config, 'record-lock'), /stop_after_record_read/)
  assert.equal(remoteReadWasLocked, true)
  assert.equal(released, true)
  assert.equal(locked, false)
})
