import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { loadConfig } from '../../shared/config.js'
import { registerProductionResubmitRoute, resubmitProductionOrder, resubmittedProductionPayload } from './production-order-resubmit.js'

test('resubmission preserves business data, all attachments, clears workflow facts and leaves source intact', () => {
  const source = { sku: '0', orderQuantity: 0, remark: '', supplier: '原供应商',
    productImages: [{ asset_id: 'original' }], cadImages: [], sampleImages: [{ asset_id: 'sample' }],
    moldImages: [{ asset_id: 'mold' }], finalConfirmationImages: [{ file_token: 'final' }],
    sampleResult: '入库发货', voidStatus: '作废', shipped: '已发货', cadSubmittedAt: 'old', moldConfirmedAt: 'old',
    fields: { 工费: 0, 生产单是否作废: '作废', CAD确认结果: '可生产', 合同导出时间: 'old' } }
  const before = structuredClone(source)
  const result = resubmittedProductionPayload(source, 'source', 'request')
  for (const key of ['sku', 'orderQuantity', 'remark', 'supplier', 'productImages', 'cadImages', 'sampleImages', 'moldImages', 'finalConfirmationImages']) {
    assert.deepEqual(result[key], source[key as keyof typeof source], key)
  }
  for (const key of ['sampleResult', 'voidStatus', 'shipped', 'cadSubmittedAt', 'moldConfirmedAt']) assert.equal(result[key], undefined)
  assert.deepEqual(result.fields, { 工费: 0 })
  assert.deepEqual(source, before)
})

function fixture(overrides: Record<string, unknown> = {}, roles = ['sales'], allowed = true) {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const source = { id: 'source', salesperson_union_id: 'owner', handler_union_id: 'follower',
    workflow_status: '已作废', void_status: '作废', remake_result: null, order_type: '样品', sku: '0',
    payload: { sku: '0', supplier: '原供应商', productImages: [{ asset_id: 'original' }] }, ...overrides }
  let created: string | undefined
  let fail = false
  const query = async (sql: string, params?: unknown[]) => {
    queries.push({ sql, params })
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'owner', user_id: 'user', gray_enabled: true }] }
    if (sql.includes('SELECT DISTINCT r.code')) return { rows: roles.map(code => ({ code })) }
    if (sql.includes('SELECT DISTINCT p.action_key')) return { rows: allowed ? [{ action_key: 'production.order.create' }] : [] }
    if (sql.includes('SELECT po.*')) return { rows: [source] }
    if (sql.includes("payload->>'resubmissionKey'")) return { rows: created ? [{ id: created }] : [] }
    if (sql.includes('INSERT INTO production_orders')) { created = String(params?.[0]); return { rows: [] } }
    if (sql.includes('INSERT INTO audit_logs') && fail) { created = undefined; throw new Error('audit_failed') }
    return { rows: [] }
  }
  return { pool: { query, connect: async () => ({ query, release() {} }) } as never, queries, source, fail: () => { fail = true } }
}
const actor = { userId: 'user', unionId: 'owner', grayEnabled: true }

test('owner creates independent local order, retries return same record and source is never updated', async () => {
  const f = fixture()
  const first = await resubmitProductionOrder(f.pool, 'source', actor, 'request', false)
  assert.equal((await resubmitProductionOrder(f.pool, 'source', actor, 'request', false)).id, first.id)
  assert.equal(f.queries.filter(q => q.sql.includes('INSERT INTO production_orders')).length, 1)
  assert.equal(f.queries.some(q => /^(UPDATE |DELETE FROM|INSERT INTO (production_quotes|supplier_contracts))/.test(q.sql)), false)
  assert.ok(f.queries.some(q => q.sql.includes('FOR UPDATE OF po')))
  assert.ok(f.queries.some(q => q.sql.includes('pg_advisory_xact_lock')))
  assert.equal(f.queries.at(-1)?.sql, 'COMMIT')
})

test('nonowner, quoter, reader, missing policy, pending and return records cannot resubmit', async () => {
  for (const f of [fixture({ salesperson_union_id: 'other' }), fixture({}, ['quoter']), fixture({}, ['production_reader']),
    fixture({}, ['sales'], false), fixture({ workflow_status: '待确认作废', void_status: null }), fixture({ remake_result: '确认退货' })]) {
    await assert.rejects(resubmitProductionOrder(f.pool, 'source', actor, 'request', false))
    assert.equal(f.queries.some(q => q.sql.includes('INSERT INTO production_orders')), false)
  }
})

test('audit failure rolls creation back and preserves retry', async () => {
  const f = fixture(); f.fail()
  await assert.rejects(resubmitProductionOrder(f.pool, 'source', actor, 'request', false), /audit_failed/)
  assert.equal(f.queries.at(-1)?.sql, 'ROLLBACK')
})

test('resubmit endpoint requires login, validates request and deduplicates successful retries', async () => {
  const f = fixture()
  const app = Fastify(); await app.register(cookie)
  registerProductionResubmitRoute(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), f.pool)
  try {
    const url = '/api/production-workspace/source/resubmit'
    assert.equal((await app.inject({ method: 'POST', url, payload: {} })).statusCode, 401)
    assert.equal((await app.inject({ method: 'POST', url, headers: { cookie: 'test_session=test' }, payload: {} })).statusCode, 400)
    const payload = { idempotencyKey: '99999999-9999-4999-8999-999999999999' }
    const first = await app.inject({ method: 'POST', url, headers: { cookie: 'test_session=test' }, payload })
    assert.equal(first.statusCode, 200, first.body)
    const retry = await app.inject({ method: 'POST', url, headers: { cookie: 'test_session=test' }, payload })
    assert.equal(retry.statusCode, 200, retry.body)
    assert.equal(retry.json().id, first.json().id)
    assert.equal(retry.json().created, false)
  } finally { await app.close() }
})
