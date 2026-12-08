import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { loadConfig } from '../../shared/config.js'
import { TEST_RECORD_OWNER_UNION_ID as owner } from '../../shared/test-records.js'
import { registerProductionAssignmentDraftRoute } from './production-assignment-draft.js'
import { registerProductionHandlerAssignmentRoute } from './production-handler-assignment.js'
import { registerProductionSupplierDraftRoute } from './production-supplier-draft.js'
import { applyProductionAction } from './production-order-actions.js'
import { resubmitProductionOrder } from './production-order-resubmit.js'
import { applyLaborAction } from './labor-actions.js'
import { increaseLaborFee } from './labor-increase.js'
import { applyLaborBatchFinalResult } from './labor-batch-final-results.js'
import { createHash } from 'node:crypto'
import { registerLaborWorkspaceActionRoutes } from './labor-workspace-action-routes.js'

const id = '8dbd52ce-798c-4a92-9cf8-44a57bdf11e1'
const actor = { userId: 'user-id', unionId: 'on-other-admin', name: '其他管理员' }
const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' })
const source = {
  id, payload: { testRecordOwnerUnionId: owner }, create_method: 'manual', salesperson_union_id: actor.unionId,
  handler_union_id: actor.unionId, workflow_status: '待指派跟单员', order_type: '大货', labor_status: '审核通过',
  production_quote_id: id, feishu_record_id: null, final_price: 1, final_plate_fee: 0, contract_status: '未下发',
  effective_quoter_union_id: actor.unionId, quoter_union_id: actor.unionId,
  void_status: null, cad_result: null, sample_result: null, remake_result: null, shipped: null,
}

function fixture(row: Record<string, unknown>) {
  const calls: string[] = []
  const query = async (sql: string) => {
    calls.push(sql)
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: actor.unionId, user_id: actor.userId, name: actor.name }] }
    if (sql.includes('SELECT DISTINCT r.code')) return { rows: [{ code: 'super_admin' }] }
    if (sql.includes('SELECT DISTINCT p.action_key')) return { rows: [{ action_key: 'production.order.create', role_code: 'super_admin' }] }
    if (sql.includes('FOR UPDATE')) return { rows: [row] }
    if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id }] }
    return { rows: [] }
  }
  return { calls, pool: { query, connect: async () => ({ query, release() {} }) } as never }
}

for (const [register, suffix, payload, status] of [
  [registerProductionAssignmentDraftRoute, 'assignment-draft', { inline: true, urgency: '紧急' }, '待指派跟单员'],
  [registerProductionHandlerAssignmentRoute, 'handler-assignment', { handlerId: null }, '待指派跟单员'],
  [registerProductionSupplierDraftRoute, 'supplier-draft', { needLaborConfirmation: true }, '待确认供应商'],
] as const) {
  test(`production ${suffix} checks test ownership again after locking`, async t => {
    const f = fixture({ ...source, workflow_status: status, payload: { ...source.payload, needsCadConfirmation: false } })
    const app = Fastify()
    t.after(() => app.close())
    await app.register(cookie)
    await register(app, config, f.pool)
    const response = await app.inject({
      method: 'PATCH', url: `/api/production-workspace/${id}/${suffix}`,
      headers: { cookie: 'test_session=test' }, payload,
    })
    assert.equal(response.statusCode, 404, response.body)
    assert.ok(f.calls.includes('ROLLBACK'))
    assert.ok(!f.calls.some(sql => sql.startsWith('UPDATE') || sql.startsWith('INSERT')))
  })
}

test('production workflow cannot mutate a test record through another super admin', async () => {
  const f = fixture({ ...source, workflow_status: '待确认CAD' })
  await assert.rejects(applyProductionAction(f.pool, id, actor, 'confirm_cad', { cadResult: '重画', reason: '原因' }),
    /production_order_not_found/)
  assert.ok(f.calls.includes('ROLLBACK'))
  assert.ok(!f.calls.some(sql => sql.startsWith('UPDATE') || sql.startsWith('INSERT')))
})

test('production resubmit rejects a marked source even when the caller remains its salesperson', async () => {
  const f = fixture({ ...source, workflow_status: '已作废', void_status: '作废' })
  await assert.rejects(resubmitProductionOrder(f.pool, id, actor, 'test-request', false), /production_order_resubmit_forbidden/)
  assert.ok(f.calls.includes('ROLLBACK'))
  assert.ok(!f.calls.some(sql => sql.startsWith('UPDATE') || sql.startsWith('INSERT')))
})

for (const operation of ['action', 'increase', 'batch-final'] as const) {
  test(`labor ${operation} rejects a record marked while waiting for its lock`, async () => {
    const f = fixture({ ...source })
    const row = { ...source, fields: {} } as never
    const promise = operation === 'action'
      ? applyLaborAction(f.pool, row, actor, 'withdraw_approval', '', { roles: ['super_admin'] })
      : operation === 'increase'
        ? increaseLaborFee(f.pool, row, actor, ['super_admin'])
        : applyLaborBatchFinalResult(f.pool, row, actor, { finalPrice: 2 }, 'set', ['super_admin'])
    await assert.rejects(promise, /labor_not_found/)
    assert.ok(f.calls.includes('ROLLBACK'))
    assert.ok(!f.calls.some(sql => sql.startsWith('UPDATE') || sql.startsWith('INSERT')))
  })
}

test('batch-final replay still checks the locked current record before returning its old receipt', async () => {
  const calls: string[] = []
  const request = { requestId: id, recordIds: [id], unionId: actor.unionId }
  const query = async (sql: string) => {
    calls.push(sql)
    if (sql.includes('SELECT actor_union_id')) return { rows: [{
      actor_union_id: actor.unionId,
      request_hash: createHash('sha256').update(JSON.stringify({ recordIds: [id], operation: 'set', finalPrice: 2 })).digest('hex'),
    }] }
    if (sql.includes('FROM labor_batch_final_receipts')) return { rows: [{ result: { ok: true, finalPrice: '2' } }] }
    if (sql.includes('FOR UPDATE OF pq, l')) return { rows: [source] }
    return { rows: [] }
  }
  await assert.rejects(applyLaborBatchFinalResult(
    { connect: async () => ({ query, release() {} }) } as never, source as never, actor,
    { finalPrice: 2 }, 'set', ['super_admin'], request,
  ), /labor_not_found/)
  assert.ok(calls.includes('ROLLBACK'))
})

test('labor action route reports a row newly hidden by test isolation without sending a failure notice', async t => {
  const calls: string[] = []
  const query = async (sql: string) => {
    calls.push(sql)
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: actor.unionId, user_id: actor.userId, name: actor.name }] }
    if (sql.includes('SELECT DISTINCT r.code')) return { rows: [{ code: 'super_admin' }] }
    if (sql.includes('FOR UPDATE OF pq, l')) return { rows: [source] }
    if (sql.includes('FROM labor_fee_confirmations l')) return { rows: [{ ...source, fields: {}, payload: {} }] }
    return { rows: [] }
  }
  const app = Fastify()
  t.after(() => app.close())
  await app.register(cookie)
  await registerLaborWorkspaceActionRoutes(app, config, { query, connect: async () => ({ query, release() {} }) } as never)
  const response = await app.inject({
    method: 'POST', url: `/api/labor-fee-confirmations/${id}/actions`,
    headers: { cookie: 'test_session=test' }, payload: { action: 'withdraw_approval' },
  })
  assert.equal(response.statusCode, 404, response.body)
  assert.ok(calls.some(sql => sql.includes('FOR UPDATE OF pq, l')))
  assert.ok(calls.includes('ROLLBACK'))
  assert.ok(!calls.some(sql => /INSERT INTO (notifications|outbox_messages)/.test(sql)))
})
