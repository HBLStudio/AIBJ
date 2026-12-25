import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerNewQuoteWorkspaceRoutes } from './new-quote-workspaces.js'

async function fixture(options: {
  status?: string
  quoter?: string
  deleted?: 'pq' | 'l'
  fields?: Record<string, unknown>
  legacy?: string | null
  role?: string
  failSave?: boolean
} = {}) {
  const initialFields = { 材质: 'S925', 款式: '吊坠', 倒模重量: '1', 半成品重量: '1', 规格: '链长：10cm', 关联报价ID: 'related-old' }
  const state = {
    payload: { marker: 'keep', fields: { ...initialFields, ...options.fields } },
    rows: [{ id: 'previous' }], version: 7, saves: [] as unknown[][],
  }
  const before = structuredClone(state)
  const calls: Array<{ sql: string; params: unknown[] }> = []
  let inTransaction = false
  let released = false
  const query = async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params })
    if (sql === 'BEGIN') { inTransaction = true; return { rows: [] } }
    if (sql === 'COMMIT') { inTransaction = false; return { rows: [] } }
    if (sql === 'ROLLBACK') { Object.assign(state, structuredClone(before)); inTransaction = false; return { rows: [] } }
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'actor-union', user_id: 'actor-id' }] }
    if (sql.includes('FROM role_assignments')) return { rows: [{ code: options.role ?? 'quoter' }] }
    if (sql.includes('SELECT l.production_quote_id')) return { rows: [{ production_quote_id: 'pq-id' }] }
    if (sql.includes('SELECT pq.id FROM production_quotes pq')) return { rows: [{ id: 'pq-id' }] }
    if (sql.includes('SELECT DISTINCT po.id')) return { rows: [{ id: 'order-id' }] }
    if (sql.includes('pg_advisory_xact_lock') || sql.includes('FROM production_orders WHERE id = $1 FOR UPDATE')) return { rows: [] }
    if (sql.includes('FOR UPDATE OF pq, l')) {
      const quoter = options.quoter ?? 'actor-union'
      const hidden = options.deleted && sql.includes(`${options.deleted}.deleted_at IS NULL`)
      const invisible = sql.includes('pq.effective_quoter_union_id = $3') && quoter !== params[2]
      return { rows: hidden || invisible ? [] : [{
        payload: state.payload, labor_status: options.status ?? '报价处理',
        quoter_union_id: quoter, legacy_labor_id: options.legacy ?? null,
      }] }
    }
    if (sql.includes('SELECT l.id,') && sql.includes('FROM labor_fee_confirmations')) return { rows: [{
      id: 'labor-id', production_quote_id: 'pq-id', fields: initialFields,
      labor_status: '报价处理', quoter_union_id: 'actor-union', legacy_labor_id: options.legacy ?? null,
    }] }
    if (sql.includes('FROM quotes q')) return { rows: [{ feishu_record_id: (params[0] as string[])[0], payload: { fields: {} } }] }
    if (sql.includes('FROM labor_detail_sets')) return { rows: [{ rows: state.rows, version: state.version }] }
    if (sql.includes('INSERT INTO labor_detail_sets')) {
      state.rows = JSON.parse(String(params[2])); state.version = Number(params[1]); return { rows: [] }
    }
    if (sql.includes('SELECT payload FROM production_quotes')) return { rows: [{ payload: state.payload }] }
    if (sql.includes('UPDATE production_quotes SET payload')) { state.payload = params[1] as typeof state.payload; return { rows: [] } }
    if (sql.includes('SELECT pq.feishu_record_id')) return { rows: [] }
    if (sql.includes('COALESCE(MAX(version)')) return { rows: [{ version: 1 }] }
    if (sql.includes('INSERT INTO labor_save_records')) {
      if (options.failSave) throw new Error('test_save_failure')
      state.saves.push(params); return { rows: [] }
    }
    throw new Error(`Unexpected SQL: ${sql}`)
  }
  const pool = {
    query: async (sql: string, params: unknown[]) => {
      assert.equal(inTransaction, false, 'pool query during transaction')
      return query(sql, params)
    },
    connect: async () => ({ query, release() { released = true } }),
  } as unknown as Pool
  const app = Fastify()
  await app.register(cookie)
  await registerNewQuoteWorkspaceRoutes(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const save = (extra: Record<string, unknown> = {}) => app.inject({
    method: 'PUT', url: '/api/labor-fee-confirmations/labor-id/detail-rows',
    headers: { cookie: 'test_session=test-only' },
    payload: { rows: [{ id: 'chain', groupKey: '链条明细', sourceType: 'custom', fieldValues: { unitWeight: '10', unit: 'm' } }], ...extra },
  })
  return { app, state, before, calls, save, released: () => released }
}

for (const [label, change] of [
  ['submitted', { status: '老板审核' }],
  ['approved', { status: '审核通过' }],
  ['reassigned', { quoter: 'other-union' }],
  ['deleted quote', { deleted: 'pq' }],
  ['deleted labor', { deleted: 'l' }],
  ['relinked quote', { fields: { 关联报价ID: 'related-new' } }],
  ['changed material', { fields: { 材质: '铜' } }],
  ['changed style', { fields: { 款式: '戒指' } }],
] as const) {
  test(`ordinary detail save refuses ${label} after precheck`, async () => {
    const f = await fixture(change)
    try {
      // Explicit preview values must not hide a concurrent target change.
      const response = await f.save({ material: 'S925', style: '吊坠' })
      assert.equal(response.statusCode, 409, response.body)
      assert.equal(response.json().error, 'labor_status_changed')
      assert.deepEqual(f.state, f.before)
      assert.equal(f.calls.some(({ sql }) => /^(INSERT|UPDATE)/.test(sql)), false)
      assert.equal(f.calls.at(-1)?.sql, 'ROLLBACK')
      assert.equal(f.released(), true)
    } finally { await f.app.close() }
  })
}

test('ordinary detail save locks order and parent before details and recalculates current fields', async () => {
  const f = await fixture({ fields: { 规格: '链长：40cm', 最新字段: '保留' } })
  try {
    const response = await f.save()
    assert.equal(response.statusCode, 200, response.body)
    const index = (sql: string) => f.calls.findIndex((call) => call.sql.includes(sql))
    assert.ok(index('FROM production_orders WHERE id = $1 FOR UPDATE') >= 0)
    assert.ok(index('FROM production_orders WHERE id = $1 FOR UPDATE') < index('FOR UPDATE OF pq, l'))
    assert.ok(index('FOR UPDATE OF pq, l') < index('FROM labor_detail_sets'))
    assert.equal(f.state.payload.fields.半成品重量, '4')
    assert.equal(response.json().calculation.inputs.fields.半成品重量, '4')
    assert.equal(f.state.payload.marker, 'keep')
    assert.equal(f.state.version, 8)
    assert.equal(f.state.saves.length, 1)
    assert.equal(f.calls.at(-1)?.sql, 'COMMIT')
    assert.equal(f.released(), true)
  } finally { await f.app.close() }
})

test('ordinary detail save preserves legacy edit override after locking', async () => {
  const f = await fixture({ status: '审核通过', legacy: 'legacy-labor' })
  try {
    const response = await f.save()
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(f.state.version, 8)
  } finally { await f.app.close() }
})

test('legacy detail edit override does not allow stale sync-note import after approval', async () => {
  const f = await fixture({ status: '审核通过', legacy: 'legacy-labor' })
  try {
    const response = await f.save({ syncSourceRecordId: 'labor-id' })
    assert.equal(response.statusCode, 409, response.body)
    assert.equal(response.json().error, 'labor_status_changed')
    assert.deepEqual(f.state, f.before)
    assert.equal(f.calls.some(({ sql }) => /^(INSERT|UPDATE)/.test(sql)), false)
  } finally { await f.app.close() }
})

test('ordinary detail save rolls back its writes on save-record failure', async () => {
  const f = await fixture({ failSave: true })
  try {
    const response = await f.save()
    assert.equal(response.statusCode, 500)
    assert.deepEqual(f.state, f.before)
    assert.equal(f.calls.at(-1)?.sql, 'ROLLBACK')
    assert.equal(f.released(), true)
  } finally { await f.app.close() }
})
