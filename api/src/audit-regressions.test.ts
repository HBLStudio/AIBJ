import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { buildApp } from './app.js'

const config = loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' })
const headers = { cookie: 'test_session=session-test' }

test('operations policy denial describes missing access rather than a required role', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_test', name: 'Test', avatar_url: null, user_id: 'user-id' }] }
      if (sql.includes('JOIN permission_policies p')) return { rows: [] }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as unknown as Pool
  const app = await buildApp(config, pool)
  try {
    const response = await app.inject({ method: 'GET', url: '/api/admin/settings', headers })
    assert.equal(response.statusCode, 403)
    assert.equal(response.json().error, 'operations_access_forbidden')
  } finally { await app.close() }
})

test('sync draft snapshots quote fields, version and details using the same transaction and parent locks', async () => {
  const queries: string[] = []
  let changed = false
  let snapshot = false
  let inserted: unknown[] | undefined
  let released = false
  const query = async (sql: string, values?: unknown[], connection = false) => {
    queries.push(sql)
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_test', name: 'Test', avatar_url: null, user_id: 'user-id' }] }
    if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'quoter' }] }
    if (sql === 'BEGIN') return { rows: [] }
    if (sql.includes('ORDER BY id FOR SHARE')) { snapshot = connection; return { rows: [] } }
    if (sql.includes('SELECT q.id, q.owner_id')) {
      const source = values?.[0] === 'rec_source'
      const row = { id: source ? 'source-id' : 'target-id', status: 'quote_review', version: 1,
        payload: { fields: { 材质: 'S925', 款式: '戒指', 报价员: [{ union_id: 'on_test' }] } },
        updated_at: new Date(), created_at: new Date(), feishu_record_id: source ? 'rec_source' : 'rec_target' }
      if (source) changed = true
      return { rows: [row] }
    }
    if (sql.includes('FROM quote_detail_sets')) {
      const quantity = changed && !(connection && snapshot) ? 2 : 1
      return { rows: [{ rows: [{ type: 'other', quantity, unitPrice: 10 }], casting_fee_suppressed: false }] }
    }
    if (sql.includes('INSERT INTO quote_sync_drafts')) { inserted = values; return { rows: [] } }
    if (sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] }
    throw new Error(`Unexpected query: ${sql}`)
  }
  const pool = {
    query: (sql: string, values?: unknown[]) => query(sql, values),
    connect: async () => ({ query: (sql: string, values?: unknown[]) => query(sql, values, true), release() { released = true } }),
  } as unknown as Pool
  const app = await buildApp(config, pool)
  try {
    const response = await app.inject({ method: 'POST', url: '/api/quotes/rec_target/sync-drafts', headers, payload: { sourceRecordId: 'rec_source' } })
    assert.equal(response.statusCode, 200)
    assert.ok(queries.indexOf('BEGIN') < queries.findIndex((sql) => sql.includes('ORDER BY id FOR SHARE')))
    assert.equal(inserted?.[3], 1)
    assert.equal(JSON.parse(String(inserted?.[7]))[0].quantity, 1)
    assert.equal(queries.at(-1), 'COMMIT')
    assert.equal(released, true)
  } finally { await app.close() }
})
