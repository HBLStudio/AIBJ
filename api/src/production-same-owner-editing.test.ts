import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { productionDetailFieldPermissions, assertProductionAttachmentsEditable } from './production-order-detail.js'
import { registerProductionOrderSaveRoute } from './production-order-save.js'
import { registerProductionAssignmentDraftRoute } from './production-assignment-draft.js'
import { registerProductionHandlerAssignmentRoute } from './production-handler-assignment.js'
import { registerProductionSupplierDraftRoute } from './production-supplier-draft.js'

const id = '8dbd52ce-798c-4a92-9cf8-44a57bdf11e1'
const stages = ['待提交CAD', '工费确认中', '待合同下单', '待确认样品', '已完成', '已作废', '退货']

test('same owner and assigned follower retains both field capabilities and attachment editing at every stage', () => {
  for (const workflowStatus of stages) {
    const input = { salesPolicy: true, followerPolicy: true, isSuperAdmin: false, isSalesOwner: true, isAssignedFollower: true, workflowStatus }
    assert.deepEqual(productionDetailFieldPermissions(input), { canEditSalesFields: true, canEditFollowerFields: true }, workflowStatus)
    assert.doesNotThrow(() => assertProductionAttachmentsEditable(input, ['productImages', 'customerLogos', 'dxfFiles', 'cadImages']), workflowStatus)
  }
})

async function fixture(t: test.TestContext, status: string, options: { handler?: string; owner?: string; actor?: string; role?: string; deny?: string; linked?: boolean; contractReturned?: boolean; fail?: boolean; singleRole?: boolean } = {}) {
  const queries: Array<{ sql: string; values?: unknown[] }> = []
  const row = {
    id, salesperson_union_id: options.owner ?? 'person', handler_union_id: options.handler ?? 'person',
    workflow_status: status, void_status: status === '已作废' ? '作废' : null,
    remake_result: status === '退货' ? '确认退货' : null, shipped: status === '已完成' ? '已发货' : null,
    feishu_record_id: null, create_method: 'manual', cad_result: '已确认', order_type: '大货',
    sku: 'OLD', created_at: '2026-11-01T00:00:00Z',
    payload: { needsCadConfirmation: false, needsMold: false, supplier: '易发配件', material: 'S925', remark: '保留', ...(options.contractReturned ? { contractReturnPending: true } : {}) },
  }
  const query = async (sql: string, values?: unknown[]) => {
    queries.push({ sql, values })
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: options.actor ?? 'person', user_id: 'user', gray_enabled: true, acting_as_role: options.singleRole ? options.role : null }] }
    const policyRole = options.singleRole ? String(values?.[1]) : options.role ?? 'design_dev'
    const allowed = (key: string) => key !== options.deny && (!options.singleRole || key === 'workspace.access'
      || policyRole === 'sales' && ['production.order.edit_sales', 'production.confirm_order', 'production.void'].includes(key)
      || policyRole === 'order_follower' && ['production.order.edit_follower', 'production.confirm_supplier'].includes(key))
    if (sql.includes('SELECT p.role_code')) return { rows: allowed(String(values?.[2])) ? [{ role_code: policyRole }] : [] }
    if (sql.includes('SELECT DISTINCT p.action_key')) return { rows: ['workspace.access', 'production.order.edit_sales', 'production.order.edit_follower', 'production.confirm_order', 'production.confirm_supplier', 'production.void'].filter(allowed).map(action_key => ({ action_key })) }
    if (sql.includes('SELECT DISTINCT r.code')) return { rows: values?.[2] === options.deny && options.deny ? [] : [{ code: options.role ?? 'design_dev' }] }
    if (sql.includes('FOR UPDATE OF po')) return { rows: [row] }
    if (sql.includes('SELECT u.name FROM users')) return { rows: [{ name: '新跟单员' }] }
    if (sql.includes('FROM reference_records r')) return { rows: [{ payload: { fields: { 供应商名称: '新供应商', 采购员: 'new-purchaser' } }, purchaser_union_id: 'new-purchaser', purchaser_name: '新采购员' }] }
    if (sql.includes('SELECT pq.labor_status, pq.contract_status')) return { rows: options.linked ? [{ labor_status: options.contractReturned ? '退回跟单' : '报价处理', contract_status: options.contractReturned ? '已撤回' : '未下发' }] : [] }
    if (sql.includes('SELECT 1 FROM production_quotes')) return { rows: options.linked ? [{}] : [] }
    if (sql.startsWith('UPDATE production_orders') && options.fail) throw new Error('database unavailable')
    return { rows: [] }
  }
  const pool = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool
  const app = Fastify()
  await app.register(cookie)
  await app.register(multipart)
  const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' })
  await registerProductionOrderSaveRoute(app, config, pool)
  await registerProductionAssignmentDraftRoute(app, config, pool)
  await registerProductionHandlerAssignmentRoute(app, config, pool)
  await registerProductionSupplierDraftRoute(app, config, pool)
  t.after(() => app.close())
  return { row, queries, save: (body: Record<string, unknown>, suffix = '') => app.inject({ method: 'PATCH', url: '/api/production-workspace/' + id + suffix, headers: { cookie: 'test_session=test' }, payload: body }) }
}

const requests: Array<[string, Record<string, unknown>]> = [
  ['', { sku: 'NEW', productionRequirements: '新业务要求', followerSku: 'FOLLOW', followerRequirements: '新跟单要求', remark: '新备注' }],
  ['/assignment-draft', { inline: true, orderQuantity: 50 }],
  ['/handler-assignment', { handlerId: 'next-person' }],
  ['/supplier-draft', { quoterUnionId: null, needLaborConfirmation: true }],
]

for (const [suffix, body] of requests) {
  test('same person saves ' + (suffix || 'details') + ' without a stage transition, including closed stages', async (t) => {
    for (const status of stages) {
      const f = await fixture(t, status)
      const response = await f.save(body, suffix)
      assert.equal(response.statusCode, 200, status + ': ' + response.body)
      const update = f.queries.find(({ sql }) => sql.startsWith('UPDATE production_orders'))!
      assert.ok(update, status)
      assert.ok(!update.sql.includes('workflow_status ='))
      assert.ok(f.queries.some(({ sql }) => sql.includes('INSERT INTO audit_logs')))
      assert.ok(f.queries.some(({ sql }) => sql === 'COMMIT'))
    }
  })
}

test('exception is recomputed from locked current ownership and never trusts client flags', async (t) => {
  for (const options of [{ handler: 'other' }, { owner: 'other' }, { actor: 'other' }, { role: 'production_reader' }, { deny: 'production.order.edit_sales' }]) {
    const f = await fixture(t, '工费确认中', options)
    const response = await f.save({ remark: '越权', canEditAcrossWorkflow: true })
    assert.ok([403, 404, 409].includes(response.statusCode), response.body)
    assert.ok(!f.queries.some(({ sql }) => sql.startsWith('UPDATE production_orders') || sql === 'COMMIT'))
  }
})

for (const role of ['sales', 'order_follower']) {
  test(`current ${role} identity maintains both sides of its own same-person order`, async (t) => {
    for (const status of ['待确认供应商', '工费确认中', '已完成']) {
      for (const [suffix, body] of requests) {
        const f = await fixture(t, status, { role, singleRole: true })
        const response = await f.save(body, suffix)
        assert.equal(response.statusCode, 200, `${role}/${status}/${suffix}: ${response.body}`)
        assert.ok(f.queries.some(({ sql }) => sql === 'COMMIT'))
      }
    }
  })
}

test('same person cannot change supplier choices after linked labor exists and failed writes roll back', async (t) => {
  const linked = await fixture(t, '工费确认中', { linked: true })
  assert.equal((await linked.save({ quoterUnionId: null }, '/supplier-draft')).statusCode, 409)
  assert.ok(!linked.queries.some(({ sql }) => sql === 'COMMIT'))
  const failed = await fixture(t, '工费确认中', { fail: true })
  assert.equal((await failed.save({ remark: '保留草稿' })).statusCode, 500)
  assert.ok(failed.queries.some(({ sql }) => sql === 'ROLLBACK'))
})

test('returned contract lets the assigned follower save only the supplier draft until resubmission', async (t) => {
  const returned = await fixture(t, '待确认供应商', { linked: true, contractReturned: true, role: 'order_follower', singleRole: true })
  const response = await returned.save({ supplier: '新供应商' }, '/supplier-draft')
  assert.equal(response.statusCode, 200, response.body)
  const savedOrder = returned.queries.find(({ sql }) => sql.startsWith('UPDATE production_orders'))
  assert.equal((savedOrder?.values?.[1] as Record<string, unknown>).supplier, '新供应商')
  assert.equal(returned.queries.some(({ sql }) => /UPDATE (production_quotes|labor_fee_confirmations|supplier_contracts)/.test(sql)), false)

  for (const body of [{ quoterUnionId: null }, { supplier: '新供应商', needLaborConfirmation: true }]) {
    const invalid = await fixture(t, '待确认供应商', { linked: true, contractReturned: true, role: 'order_follower', singleRole: true })
    assert.equal((await invalid.save(body, '/supplier-draft')).statusCode, 409)
    assert.ok(!invalid.queries.some(({ sql }) => sql.startsWith('UPDATE production_orders') || sql === 'COMMIT'))
  }
  const notReturned = await fixture(t, '待确认供应商', { linked: true, role: 'order_follower', singleRole: true })
  assert.equal((await notReturned.save({ supplier: '新供应商' }, '/supplier-draft')).statusCode, 409)
})

test('follower identity can maintain own follower fields at later stages without obtaining business role', async (t) => {
  const f = await fixture(t, '工费确认中', { role: 'order_follower', deny: 'production.order.edit_sales' })
  assert.equal((await f.save({ followerRequirements: '新跟单要求' })).statusCode, 200)
  assert.equal((await f.save({ remark: '不应获得业务权限' })).statusCode, 403)
})

test('changing current follower immediately restores stage restrictions and never reuses legacy assignment', async (t) => {
  const f = await fixture(t, '工费确认中')
  assert.equal((await f.save({ remark: '兼任可改' })).statusCode, 200)
  f.row.handler_union_id = 'other'
  Object.assign(f.row.payload, { handlerId: 'person' })
  assert.equal((await f.save({ remark: '改派后不可改' })).statusCode, 409)
})

test('administrator save checks locked field stages and cannot mix locked fields into an allowed edit', async (t) => {
  for (const [status, body, expected] of [
    ['待指派跟单员', { remark: '业务备注' }, 200],
    ['待指派跟单员', { followerRequirements: '越阶段' }, 409],
    ['待提交CAD', { followerRequirements: '跟单要求' }, 200],
    ['待提交CAD', { remark: '越阶段' }, 409],
    ['待确认供应商', { followerRequirements: '合法跟单要求', remark: '夹带业务修改' }, 409],
    ['工费确认中', { followerRequirements: '越阶段' }, 409],
    ['待合同下单', { remark: '越阶段' }, 409],
    ['已完成', { followerRequirements: '越阶段' }, 409],
  ] as const) {
    const f = await fixture(t, status, { actor: 'admin', role: 'super_admin', owner: 'sales', handler: 'follower' })
    const response = await f.save(body)
    assert.equal(response.statusCode, expected, `${status}: ${response.body}`)
    if (expected !== 200) {
      assert.ok(!f.queries.some(({ sql }) => sql.startsWith('UPDATE production_orders') || sql === 'COMMIT'))
      assert.ok(f.queries.some(({ sql }) => sql === 'ROLLBACK'))
    }
  }
})

test('administrator uses the displayed supplier stage for another persons same-owner order', async (t) => {
  for (const status of ['待指派跟单员', '待提交CAD', '待确认CAD']) {
    for (const [body, expected] of [[{ followerRequirements: '供应商确认阶段要求' }, 200], [{ remark: '已过业务编辑阶段' }, 409]] as const) {
      const f = await fixture(t, status, { actor: 'admin', role: 'super_admin' })
      const response = await f.save(body)
      assert.equal(response.statusCode, expected, `${status}: ${response.body}`)
      if (expected !== 200) assert.ok(!f.queries.some(({ sql }) => sql.startsWith('UPDATE production_orders') || sql === 'COMMIT'))
    }
  }
})

test('same-person reassignment and clearing require business editing policy as well as assignment policy', async (t) => {
  for (const handlerId of ['next-person', null]) {
    const f = await fixture(t, '已完成', { deny: 'production.order.edit_sales' })
    assert.equal((await f.save({ handlerId }, '/handler-assignment')).statusCode, 403)
    assert.ok(!f.queries.some(({ sql }) => sql.startsWith('UPDATE ') || sql === 'COMMIT'))
  }
})

test('auxiliary field routes follow the displayed supplier step for an administrator outside the same-person exception', async (t) => {
  for (const status of ['待指派跟单员', '待提交CAD', '待确认CAD', '待确认供应商']) {
    for (const [suffix, body, expected] of [
      ['/supplier-draft', { quoterUnionId: null, needLaborConfirmation: true }, 200],
      ['/assignment-draft', { inline: true, orderQuantity: 1 }, 409],
      ['/handler-assignment', { handlerId: 'next-person' }, 409],
    ] as const) {
      const f = await fixture(t, status, { actor: 'admin', role: 'super_admin' })
      Object.assign(f.row, { cad_result: null })
      Object.assign(f.row.payload, { needsCadConfirmation: true })
      const response = await f.save(body, suffix)
      assert.equal(response.statusCode, expected, `${status}${suffix}: ${response.body}`)
      if (expected !== 200) assert.ok(!f.queries.some(({ sql }) => sql.startsWith('UPDATE production_orders') || sql === 'COMMIT'))
    }
  }
})
