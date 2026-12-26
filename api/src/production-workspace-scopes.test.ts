import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { applyProductionVisibility, canActOnProductionOrder, canCreateProductionOrder, getProductionWorkspaceRoles, hasProductionWorkspaceAccess } from './production-order-access.js'
import { registerProductionOrderSaveRoute } from './production-order-save.js'
import { registerProductionAssignmentDraftRoute } from './production-assignment-draft.js'
import { registerProductionHandlerAssignmentRoute } from './production-handler-assignment.js'
import { registerProductionSupplierDraftRoute } from './production-supplier-draft.js'
import { applyProductionAction } from './production-order-actions.js'
import { TEST_RECORD_OWNER_FIELD, TEST_RECORD_OWNER_UNION_ID } from '../../shared/test-records.js'

const id = '8dbd52ce-798c-4a92-9cf8-44a57bdf11e1'
const editorKeys = ['workspace.access', 'production.order.edit_sales', 'production.order.edit_follower']
type Options = { roles?: string[]; status?: string; deny?: string; sourceSync?: boolean; finalFromCad?: boolean; linked?: boolean; revokedAtLock?: boolean; testRecord?: boolean }

async function fixture(t: test.TestContext, options: Options = {}) {
  const queries: Array<{ sql: string; values?: unknown[] }> = []
  let locked = false
  const roles = options.roles ?? ['workspace_editor']
  const row = {
    id, feishu_record_id: null, create_method: 'manual', salesperson_union_id: 'other-sales', handler_union_id: 'other-follower',
    workflow_status: options.status ?? '已完成', void_status: options.status === '已作废' ? '作废' : null,
    shipped: options.status === '已完成' ? '已发货' : null, remake_result: null, cad_result: '已确认', order_type: '大货',
    sku: 'OLD', created_at: '2026-11-01T00:00:00Z', material: 'S925', final_confirmation_from_cad: options.finalFromCad,
    payload: { sku: 'OLD', followerSku: 'FOLLOW', remark: '保留', needsCadConfirmation: false,
      cadImages: [{ file_token: 'cad-old' }], productImages: [{ file_token: 'product-old' }],
      customerLogos: [{ file_token: 'logo-old' }], finalConfirmationImages: [{ file_token: 'final-old' }],
      ...(options.testRecord ? { [TEST_RECORD_OWNER_FIELD]: TEST_RECORD_OWNER_UNION_ID } : {}),
      ...(options.sourceSync ? { designSourceSync: true } : {}) },
  }
  if (options.sourceSync) row.handler_union_id = row.salesperson_union_id
  const query = async (sql: string, values?: unknown[]) => {
    queries.push({ sql, values })
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'actor', user_id: 'user', gray_enabled: true }] }
    if (sql.includes('SELECT DISTINCT r.code')) {
      const key = values?.[2] as string
      return { rows: roles.filter(role => !(locked && options.revokedAtLock) && key !== options.deny
        && (role === 'workspace_editor' ? editorKeys.includes(key) : role === 'workspace_reader' ? key === 'workspace.access' : true)).map(code => ({ code, workspace: 'production' })) }
    }
    if (sql.includes('FROM personnel_workspace_scopes')) return { rows: roles.map(role_code => ({ role_code, workspace: 'production' })) }
    if (sql.includes('FOR UPDATE OF po')) { locked = true; return { rows: [row] } }
    if (sql.includes('SELECT u.name FROM users')) return { rows: [{ name: '有效跟单员' }] }
    if (sql.includes('SELECT 1 FROM users')) return { rows: [{}] }
    if (sql.startsWith('SELECT current_pq.*')) return { rows: [{
      id: options.linked ? 'linked-quote' : null, ambiguous: false, link_conflict: false,
      labor_status: options.linked ? '报价处理' : null, contract_status: options.linked ? '未下发' : null,
      contract_previously_issued: false,
    }] }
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
  return { row, pool, queries, save: (body: Record<string, unknown>, suffix = '') => app.inject({
    method: 'PATCH', url: `/api/production-workspace/${id}${suffix}`, headers: { cookie: 'test_session=test' }, payload: body,
  }) }
}

test('scoped production roles see every record but only existing jobs can act or create', async () => {
  for (const role of ['workspace_reader', 'workspace_editor']) {
    const pool = { query: async (sql: string) => ({ rows: sql.includes('personnel_workspace_scopes') ? [{ role_code: role, workspace: 'production' }] : [{ code: role, workspace: 'production' }] }) } as never
    const roles = await getProductionWorkspaceRoles(pool, { userId: 'user' })
    assert.equal(hasProductionWorkspaceAccess(roles), true)
    const conditions: string[] = []
    const values: Array<string | number | string[]> = []
    applyProductionVisibility(conditions, values, roles, 'actor')
    assert.ok(conditions.every(condition => !/po\.(salesperson_union_id|handler_union_id)/.test(condition)), 'all-record scope retains independent test-record isolation')
    assert.ok(conditions.some(condition => condition.includes(TEST_RECORD_OWNER_FIELD)), 'reader/editor cannot bypass the test partition')
    assert.deepEqual(values, [])
    assert.equal(canActOnProductionOrder(roles), false)
    assert.equal(canCreateProductionOrder(roles), false)
    await assert.rejects(applyProductionAction(pool, id, { userId: 'user', unionId: 'actor' }, 'void', { reason: '无流程授权' }), /production_order_action_forbidden/)
  }
  assert.equal(canActOnProductionOrder(['workspace_reader', 'sales']), true)
})

test('scoped editor cannot save another account test records through any field endpoint', async t => {
  for (const [suffix, body] of [
    ['', { sku: 'WRONG' }], ['/assignment-draft', { inline: true, orderQuantity: 0 }],
    ['/handler-assignment', { handlerId: null }], ['/supplier-draft', { quoterUnionId: null }],
  ] as const) {
    const f = await fixture(t, { testRecord: true })
    assert.equal((await f.save(body, suffix)).statusCode, 404, suffix)
    assert.ok(!f.queries.some(query => query.sql.startsWith('UPDATE production_orders')))
  }
})

test('editor saves both responsibilities on other owners and terminal records without workflow policy', async (t) => {
  for (const status of ['待指派跟单员', '待合同下单', '已完成', '已作废']) {
    const f = await fixture(t, { status })
    const response = await f.save({ sku: 'NEW', followerSku: '0', followerRequirements: '', remark: '改后', mabangOrder: '0' })
    assert.equal(response.statusCode, 200, status + response.body)
    const write = f.queries.find(q => q.sql.startsWith('UPDATE production_orders'))!
    assert.equal((write.values?.[1] as Record<string, unknown>).followerSku, '0')
    assert.equal((write.values?.[1] as Record<string, unknown>).followerRequirements, '')
    assert.doesNotMatch(write.sql, /workflow_status|void_status|shipped/)
    assert.ok(f.queries.some(q => q.sql === 'COMMIT'))
  }
})

test('editor saves assignment, handler and supplier choices without advancing or needing workflow grants', async (t) => {
  for (const status of ['待指派跟单员', '已完成', '已作废']) {
    for (const [suffix, body] of [
      ['/assignment-draft', { inline: true, orderQuantity: 0, urgency: '紧急' }],
      ['/handler-assignment', { handlerId: 'other-sales' }],
      ['/supplier-draft', { quoterUnionId: null }],
    ] as const) {
      const f = await fixture(t, { status })
      const response = await f.save(body, suffix)
      assert.equal(response.statusCode, 200, status + suffix + response.body)
      const write = f.queries.find(q => q.sql.startsWith('UPDATE production_orders'))!
      assert.doesNotMatch(write.sql, /workflow_status|void_status|shipped/)
    }
  }
})

test('reader plus ordinary sales does not extend saves or flow to other owners', async (t) => {
  for (const roles of [['workspace_reader'], ['workspace_reader', 'sales']]) {
    for (const [suffix, body] of [
      ['', { sku: 'WRONG' }], ['/assignment-draft', { inline: true, orderQuantity: 0 }],
      ['/handler-assignment', { handlerId: null }], ['/supplier-draft', { quoterUnionId: null }],
    ] as const) {
      const f = await fixture(t, { roles, status: '待指派跟单员' })
      const response = await f.save(body, suffix)
      assert.ok(response.statusCode >= 400, roles + suffix + response.body)
      assert.ok(!f.queries.some(q => q.sql.startsWith('UPDATE production_orders')))
    }
    const f = await fixture(t, { roles, status: '待指派跟单员' })
    await assert.rejects(applyProductionAction(f.pool, id, { userId: 'user', unionId: 'actor' }, 'void', { reason: '无权' }), /forbidden|not_found/)
  }
})

test('editor removes four image types at terminal stage but stale original lists still conflict', async (t) => {
  for (const slot of ['productImages', 'customerLogos', 'cadImages', 'finalConfirmationImages'] as const) {
    const f = await fixture(t)
    const fileToken = f.row.payload[slot][0].file_token
    const response = await f.save({ removeAttachments: [{ slot, fileToken }] })
    assert.equal(response.statusCode, 200, slot + response.body)
    const stale = await fixture(t)
    const conflict = await stale.save({ attachmentMutationId: crypto.randomUUID(), attachmentModes: { [slot]: 'replace' },
      expectedAttachments: { [slot]: ['not-current'] } })
    assert.equal(conflict.statusCode, 409, conflict.body)
    assert.equal(conflict.json().error, 'production_order_attachment_conflict')
    assert.ok(!stale.queries.some(q => q.sql.startsWith('UPDATE production_orders')))
  }
})

test('editor retains source synchronization, policy revocation and linked supplier protection', async (t) => {
  for (const [options, body, suffix] of [
    [{ sourceSync: true }, { followerSku: 'WRONG' }, ''],
    [{ finalFromCad: true }, { removeAttachments: [{ slot: 'finalConfirmationImages', fileToken: 'final-old' }] }, ''],
    [{ linked: true }, { quoterUnionId: null }, '/supplier-draft'],
    [{ deny: 'production.order.edit_sales' }, { sku: 'WRONG' }, ''],
    [{ revokedAtLock: true }, { sku: 'WRONG' }, ''],
  ] as const) {
    const f = await fixture(t, options)
    const response = await f.save(body, suffix)
    assert.ok(response.statusCode >= 400, response.body)
    assert.ok(!f.queries.some(q => q.sql.startsWith('UPDATE production_orders')))
  }
})
