import test from 'node:test'
import assert from 'node:assert/strict'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { SUPPLIER_ROSTER_NAME_FIELD } from '../../shared/reference-config.js'
import { registerProductionSupplierDraftRoute } from './production-supplier-draft.js'

const id = '8dbd52ce-798c-4a92-9cf8-44a57bdf11e1'
const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', PRODUCTION_WORKSPACE_TEST_ONLY: 'true' })
async function fixture(t: test.TestContext, options: { role?: string; owner?: string; status?: string; authenticated?: boolean; denied?: boolean; invalidQuoter?: boolean; invalidSupplier?: boolean; failWrite?: boolean; needsCad?: boolean; complete?: boolean; linked?: boolean; recordId?: string; quoterId?: string; material?: string; omitPayloadMaterial?: boolean; supplier?: string; laborReturned?: boolean; contractStatus?: string | null; previouslyIssued?: boolean; ambiguous?: boolean; paused?: boolean; closing?: boolean } = {}) {
  const queries: Array<{ sql: string; values?: unknown[] }> = []
  const row = { handler_union_id: options.owner ?? 'follower', workflow_status: options.status ?? '待确认供应商', material: options.material ?? 'S925', cad_result: null, create_method: 'manual', feishu_record_id: options.recordId ?? null, void_status: null, shipped: options.complete ? '已发货' : null, remake_result: null, payload: { needsCadConfirmation: options.needsCad ?? false, ...(options.omitPayloadMaterial ? {} : { material: options.material ?? 'S925' }), supplier: options.supplier ?? '测试供应商', followerSku: 'FOLLOW', remark: '保留', ...(options.quoterId ? { quoterUnionId: options.quoterId } : {}) } }
  const query = async (sql: string, values?: unknown[]) => {
    queries.push({ sql, values })
    if (sql.includes('FROM auth_sessions')) return { rows: options.authenticated === false ? [] : [{ union_id: 'follower', user_id: 'user', name: '跟单员', acting_as_role: null, gray_enabled: true }] }
    if (sql.includes('SELECT 1 FROM users')) return { rows: options.invalidQuoter ? [] : [{}] }
    if (sql.includes('SELECT DISTINCT r.code')) return { rows: options.denied ? [] : [{ code: options.role ?? 'order_follower' }] }
    if (sql.includes('FOR UPDATE OF po')) return { rows: [{ ...row, pause_status: options.paused ? '已暂停' : null, close_status: options.closing ? '待审核' : null }] }
    if (sql.startsWith('SELECT current_pq.*')) return { rows: [{
      id: options.linked && !options.ambiguous ? 'linked' : null, ambiguous: options.ambiguous ?? false,
      link_conflict: options.recordId === 'conflicting-legacy-link',
      labor_status: options.laborReturned ? '退回跟单' : '报价处理',
      contract_status: options.contractStatus === undefined ? '未下发' : options.contractStatus,
      contract_previously_issued: options.previouslyIssued ?? false,
    }] }
    if (sql.includes('FROM reference_records r')) return { rows: options.invalidSupplier ? [] : [{ payload: { fields: { [SUPPLIER_ROSTER_NAME_FIELD]: '测试供应商' } }, purchaser_union_id: 'purchaser', purchaser_name: '采购员' }] }
    if (sql.startsWith('UPDATE production_orders') && options.failWrite) throw new Error('database unavailable')
    if (sql.includes('INSERT INTO notifications')) return { rows: [{ id: 'notification' }] }
    if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox' }] }
    return { rows: [] }
  }
  const pool = { query, connect: async () => ({ query, release: () => undefined }) } as unknown as Pool
  const app = Fastify()
  await app.register(cookie)
  await registerProductionSupplierDraftRoute(app, config, pool)
  t.after(() => app.close())
  return { queries, row, save: (payload: unknown) => app.inject({ method: 'PATCH', url: '/api/production-workspace/' + id + '/supplier-draft', headers: { cookie: 'test_session=test-only' }, payload }) }
}

test('supplier draft preserves unrelated values and stage, resolves purchaser and audits', async (t) => {
  const f = await fixture(t)
  const response = await f.save({ supplier: '测试供应商', quoterUnionId: 'quoter' })
  assert.equal(response.statusCode, 200, response.body)
  const update = f.queries.find((entry) => entry.sql.startsWith('UPDATE production_orders'))!
  assert.deepEqual(update.values?.[1], { ...f.row.payload, supplier: '测试供应商', purchaserUnionId: 'purchaser', purchaserName: '采购员', quoterUnionId: 'quoter' })
  assert.ok(!update.sql.includes('workflow_status'))
  assert.ok(f.queries.some((entry) => entry.sql.includes('production_order.save_supplier_draft')))
  assert.ok(f.queries.some((entry) => entry.sql === 'COMMIT'))
})

test('first supplier selection saves and syncs without a contract change notification', async (t) => {
  const f = await fixture(t, { supplier: '', recordId: 'feishu-1' })
  const response = await f.save({ supplier: '测试供应商' })
  assert.equal(response.statusCode, 200, response.body)
  assert.deepEqual(response.json(), { id, saved: true })

  const update = f.queries.find(({ sql }) => sql.startsWith('UPDATE production_orders'))!
  assert.deepEqual(update.values?.[1], { ...f.row.payload, supplier: '测试供应商', purchaserUnionId: 'purchaser', purchaserName: '采购员' })
  assert.doesNotMatch(update.sql, /workflow_status/)
  assert.ok(f.queries.some(({ sql }) => sql.includes('production_order.save_supplier_draft')))
  assert.ok(f.queries.some(({ sql }) => sql === 'COMMIT'))

  const syncJobs = f.queries.filter(({ sql }) => sql.includes('INSERT INTO jobs'))
  assert.ok(!f.queries.some(({ sql }) => sql.includes('INSERT INTO notifications')))
  assert.deepEqual(syncJobs.map(({ values }) => values?.[1]), ['feishu.production_order.update'])
  assert.deepEqual(syncJobs[0]?.values?.[0], {
    orderId: id,
    recordId: 'feishu-1',
    fields: { 供应商: '测试供应商', 采购员: [{ id: 'purchaser' }] },
    outboxId: 'outbox',
  })
})

test('supplier-only draft follows the 待确认供应商 stage instead of bypassing it', async (t) => {
  const allowed = await fixture(t)
  const saved = await allowed.save({ supplier: '测试供应商' })
  assert.equal(saved.statusCode, 200, saved.body)
  assert.ok(allowed.queries.some((entry) => entry.sql.startsWith('UPDATE production_orders')))

  const locked = await fixture(t, { status: '待提交CAD' })
  const rejected = await locked.save({ supplier: '测试供应商' })
  assert.equal(rejected.statusCode, 409, rejected.body)
  assert.equal(rejected.json().error, 'production_order_follower_fields_locked')
  assert.ok(!locked.queries.some((entry) => entry.sql.startsWith('UPDATE production_orders')))
  assert.ok(locked.queries.some((entry) => entry.sql === 'ROLLBACK'))
})

test('returned labor with an unissued contract allows a supplier-only production draft', async (t) => {
  const returned = { linked: true, laborReturned: true, supplier: '原供应商' }
  const f = await fixture(t, returned)
  const response = await f.save({ supplier: '测试供应商' })
  assert.equal(response.statusCode, 200, response.body)
  const update = f.queries.find(({ sql }) => sql.startsWith('UPDATE production_orders'))!
  assert.deepEqual(update.values?.[1], { ...f.row.payload, supplier: '测试供应商', purchaserUnionId: 'purchaser', purchaserName: '采购员' })
  assert.doesNotMatch(update.sql, /workflow_status/)
  assert.ok(f.queries.some(({ sql }) => sql.includes('production_order.save_supplier_draft')))
  assert.ok(f.queries.some(({ sql }) => sql === 'COMMIT'))
  assert.ok(!f.queries.some(({ sql }) => /UPDATE (production_quotes|labor_fee_confirmations|supplier_contracts)|INSERT INTO (notifications|jobs)/.test(sql)))

  for (const options of [{ previouslyIssued: true }, { contractStatus: '已下发' }, { contractStatus: null }, { ambiguous: true }, { recordId: 'conflicting-legacy-link' }, { status: '工费确认中' }, { owner: 'other' }, { paused: true }, { closing: true }]) {
    const locked = await fixture(t, { ...returned, ...options })
    assert.equal((await locked.save({ supplier: '测试供应商' })).statusCode, 409, JSON.stringify(options))
    assert.ok(!locked.queries.some(({ sql }) => sql.startsWith('UPDATE production_orders') || sql === 'COMMIT'))
  }
  for (const body of [{ supplier: '测试供应商', quoterUnionId: null }, { needLaborConfirmation: true }]) {
    const locked = await fixture(t, returned)
    assert.equal((await locked.save(body)).statusCode, 409)
  }
})

test('design developer saves supplier draft only on their own assigned production', async (t) => {
  for (const owner of ['follower', 'other-follower']) {
    const f = await fixture(t, { role: 'design_dev', owner })
    const response = await f.save({ supplier: '测试供应商', quoterUnionId: 'quoter' })
    assert.equal(response.statusCode, owner === 'follower' ? 200 : 409, response.body)
    assert.equal(f.queries.some(({ sql }) => sql === 'COMMIT'), owner === 'follower')
  }
})

test('quoter draft accepts only assigned quoters or the acting super admin themself', async (t) => {
  const f = await fixture(t, { role: 'super_admin' })
  const response = await f.save({ quoterUnionId: 'follower' })
  assert.equal(response.statusCode, 200, response.body)
  const eligibility = f.queries.find((entry) => entry.sql.includes('SELECT 1 FROM users u'))!
  assert.match(eligibility.sql, /r\.code = 'quoter'/)
  assert.match(eligibility.sql, /r\.code = 'super_admin'/)
  assert.doesNotMatch(eligibility.sql, /design_dev/)
  assert.deepEqual(eligibility.values, ['follower', 'follower'])
})

test('quoter draft can clear a person while preserving supplier and workflow', async (t) => {
  const f = await fixture(t, { recordId: 'feishu-1', quoterId: 'old-quoter' })
  const response = await f.save({ quoterUnionId: null })
  assert.equal(response.statusCode, 200, response.body)
  const update = f.queries.find(({ sql }) => sql.startsWith('UPDATE production_orders'))!
  assert.deepEqual(update.values?.[1], { ...f.row.payload, quoterUnionId: null })
  assert.ok(!update.sql.includes('workflow_status'))
  assert.ok(!f.queries.some(({ sql }) => sql.includes('SELECT 1 FROM users u')))
  assert.ok(f.queries.some(({ sql, values }) => sql.includes('INSERT INTO outbox_messages') && JSON.stringify((values?.[1] as { fields: unknown }).fields) === JSON.stringify({ 报价员: [] })))
  assert.ok(f.queries.some(({ sql }) => sql === 'COMMIT'))
})

test('labor review choice saves locally without changing workflow or creating Feishu updates', async (t) => {
  const needsReview = await fixture(t, { recordId: 'feishu-1' })
  const reviewResponse = await needsReview.save({ needLaborConfirmation: true })
  assert.equal(reviewResponse.statusCode, 200, reviewResponse.body)
  const reviewUpdate = needsReview.queries.find(({ sql }) => sql.startsWith('UPDATE production_orders'))!
  assert.deepEqual(reviewUpdate.values?.[1], { ...needsReview.row.payload, skipLaborConfirmation: false })
  assert.equal(reviewUpdate.values?.[2], false)
  assert.ok(!reviewUpdate.sql.includes('workflow_status'))
  assert.ok(!needsReview.queries.some(({ sql }) => sql.includes('INSERT INTO outbox_messages')))
  assert.ok(needsReview.queries.some(({ sql }) => sql.includes('production_order.save_supplier_draft')))
  assert.ok(needsReview.queries.some(({ sql }) => sql === 'COMMIT'))

  const directContract = await fixture(t, { supplier: '易发配件', recordId: 'feishu-2' })
  const skipResponse = await directContract.save({ needLaborConfirmation: false })
  assert.equal(skipResponse.statusCode, 200, skipResponse.body)
  const skipUpdate = directContract.queries.find(({ sql }) => sql.startsWith('UPDATE production_orders'))!
  assert.equal((skipUpdate.values?.[1] as Record<string, unknown>).skipLaborConfirmation, true)
  assert.equal(skipUpdate.values?.[2], false)
  assert.ok(!directContract.queries.some(({ sql }) => sql.includes('INSERT INTO outbox_messages')))

  const goldMaterial = await fixture(t, { material: '18K', omitPayloadMaterial: true, supplier: '普通供应商' })
  assert.equal((await goldMaterial.save({ needLaborConfirmation: false })).statusCode, 200)

  const unsupportedSkip = await fixture(t, { supplier: '普通供应商', material: 'S925' })
  const rejected = await unsupportedSkip.save({ needLaborConfirmation: false })
  assert.equal(rejected.statusCode, 400, rejected.body)
  assert.equal(rejected.json().error, 'production_order_labor_skip_unsupported')
  assert.ok(!unsupportedSkip.queries.some(({ sql }) => sql.startsWith('UPDATE production_orders')))
  assert.ok(unsupportedSkip.queries.some(({ sql }) => sql === 'ROLLBACK'))
})

test('quoter clearing retains permission, linked quote and transaction guards', async (t) => {
  for (const [options, expected] of [[{ owner: 'other' }, 409], [{ role: 'sales' }, 403], [{ linked: true }, 409], [{ complete: true }, 409], [{ failWrite: true }, 500]] as const) {
    const f = await fixture(t, options)
    assert.equal((await f.save({ quoterUnionId: null })).statusCode, expected)
    assert.ok(!f.queries.some(({ sql }) => sql === 'COMMIT'))
  }
})

test('supplier draft rejects unauthorized owner, stage, missing session and invalid choices', async (t) => {
  const cases: Array<[{ role?: string; owner?: string; status?: string; authenticated?: boolean; denied?: boolean; invalidQuoter?: boolean; needsCad?: boolean; complete?: boolean; linked?: boolean }, number]> = [
    [{ owner: 'other' }, 409], [{ status: '工费确认中' }, 409], [{ authenticated: false }, 401], [{ denied: true }, 403], [{ role: 'sales' }, 403], [{ invalidQuoter: true }, 400], [{ needsCad: true }, 409], [{ complete: true }, 409], [{ linked: true }, 409],
  ]
  for (const [options, status] of cases) {
    const f = await fixture(t, options)
    const response = await f.save({ quoterUnionId: 'quoter' })
    assert.equal(response.statusCode, status, response.body)
    assert.ok(!f.queries.some((entry) => entry.sql.startsWith('UPDATE production_orders')))
  }
  const invalid = await fixture(t, { invalidSupplier: true })
  assert.equal((await invalid.save({ supplier: '不存在' })).statusCode, 400)
})

test('sparse supplier patches reject unknown fields and database failure rolls back', async (t) => {
  const f = await fixture(t)
  for (const body of [{}, { purchaserUnionId: 'other' }, { supplier: '' }, { quoterUnionId: 'quoter', workflow_status: '已完成' }, { skipLaborConfirmation: true }]) assert.equal((await f.save(body)).statusCode, 400)
  const failed = await fixture(t, { failWrite: true })
  assert.equal((await failed.save({ quoterUnionId: 'quoter' })).statusCode, 500)
  assert.ok(failed.queries.some((entry) => entry.sql === 'ROLLBACK'))
  assert.ok(!failed.queries.some((entry) => entry.sql === 'COMMIT'))
})
