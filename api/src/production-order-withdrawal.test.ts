import assert from 'node:assert/strict'
import test from 'node:test'
import { applyProductionAction } from './production-order-actions.js'

const config = { PUBLIC_BASE_URL: 'https://example.test', WEB_BASE_URL: 'http://localhost:5174' }
const session = { userId: 'follower-user', unionId: 'on-follower' }
const order = {
  id: 'order-1', feishu_record_id: null, create_method: 'manual', order_type: '大货',
  void_status: null, cad_result: '可生产', sample_result: null, remake_result: null, shipped: null,
  handler_union_id: 'on-follower', salesperson_union_id: 'on-sales', material: 'S925',
  contract_exported_at: null, contract_previously_issued: false, workflow_status: '工费确认中',
  payload: { supplier: '原供应商', quoterUnionId: 'on-old-quoter', purchaserUnionId: 'on-old-purchaser' },
}

function fixture(options: {
  order?: Record<string, unknown>; role?: string; laborStatus?: string; contractStatus?: string;
  quoteCount?: number; laborCount?: number; failNotification?: boolean;
  failPurchaserNotification?: boolean; sharedRecipient?: boolean;
} = {}) {
  const calls: Array<{ sql: string; params?: unknown[] }> = []
  const client = { query: async (sql: string, params?: unknown[]) => {
    calls.push({ sql, params })
    if (sql.includes('SELECT po.id, po.feishu_record_id')) return { rows: [{ ...order, ...options.order }] }
    if (sql.includes('SELECT pq.id, pq.labor_status')) return { rows: Array.from({ length: options.quoteCount ?? 1 }, (_, i) => ({
      id: 'pq-' + i, labor_status: options.laborStatus ?? '老板审核', contract_status: options.contractStatus ?? '未下发',
      effective_quoter_union_id: 'on-current-quoter', purchaser_union_id: options.sharedRecipient ? 'on-current-quoter' : 'on-current-purchaser',
    })) }
    if (sql.includes('SELECT id FROM labor_fee_confirmations')) return { rows: Array.from({ length: options.laborCount ?? 1 }, (_, i) => ({ id: 'labor-' + i })) }
    if (sql.includes('INSERT INTO audit_logs')) return { rows: [{ id: 'audit-withdrawal' }] }
    if (sql.includes('INSERT INTO notifications')) {
      if (options.failNotification || (options.failPurchaserNotification && params?.[0] === 'on-current-purchaser')) throw new Error('database_temporarily_unavailable')
      return { rows: [{ id: 'notification-' + String(params?.[0]) }] }
    }
    return { rows: [] }
  }, release() {} }
  const pool = { query: async () => ({ rows: [{ code: options.role ?? 'order_follower' }] }), connect: async () => client } as never
  return { calls, run: () => applyProductionAction(pool, order.id, session, 'withdraw_submission', {}, false, config) }
}

for (const state of [
  { workflow_status: '工费确认中', laborStatus: '报价处理' },
  { workflow_status: '工费确认中', laborStatus: '老板审核' },
  { workflow_status: '待合同下单', laborStatus: '审核通过' },
]) test('follower withdraws before contract issue from ' + JSON.stringify(state), async () => {
  const { calls, run } = fixture({ order: { workflow_status: state.workflow_status }, laborStatus: state.laborStatus })
  const result = await run()
  assert.equal(result.workflow_status, '待确认供应商')
  const update = calls.find(({ sql }) => sql.startsWith('UPDATE production_orders SET'))!
  assert.equal((update.params?.[1] as Record<string, unknown>).withdrawalPending, true)
  assert.equal((update.params?.[1] as Record<string, unknown>).supplier, '原供应商')
  assert.equal(calls.some(({ sql }) => sql.includes("SET labor_status = '退回跟单'")), true)
  assert.equal(calls.some(({ sql }) => sql.includes('version = version + 1')), true)
  assert.equal(calls.some(({ sql }) => /DELETE|SET final_price|SET payload = '\{\}'/.test(sql)), false)
  const notifications = calls.filter(({ sql }) => sql.includes('INSERT INTO notifications'))
  assert.deepEqual(notifications.map(({ params }) => params?.[0]), ['on-current-quoter', 'on-current-purchaser'])
  const commitIndex = calls.findIndex(({ sql }) => sql === 'COMMIT')
  assert.equal(calls.filter(({ sql }) => sql.includes('INSERT INTO jobs')).length, 2)
  assert.ok(calls.findIndex(({ sql }) => sql.includes('pg_advisory_xact_lock')) < calls.findIndex(({ sql }) => sql.includes('FOR UPDATE OF po')))
  assert.ok(calls.findLastIndex(({ sql }) => sql.includes('INSERT INTO jobs')) < commitIndex)
  assert.equal(calls.some(({ sql }) => sql.includes('outbox_messages')), false)
})

for (const patch of [
  { contract_exported_at: '2026-10-28T00:00:00Z' },
  { contract_previously_issued: true },
  { workflow_status: '待确认供应商' },
  { feishu_record_id: 'rec-legacy' },
]) test('withdrawal rejects a stale or issued order ' + JSON.stringify(patch), async () => {
  const { calls, run } = fixture({ order: patch })
  await assert.rejects(run(), /production_order_withdrawal_not_allowed/)
  assert.equal(calls.some(({ sql }) => sql.startsWith('UPDATE')), false)
  assert.equal(calls.some(({ sql }) => sql === 'ROLLBACK'), true)
})

for (const options of [
  { role: 'sales' }, { role: 'production_reader' }, { order: { handler_union_id: 'on-other' } },
  { quoteCount: 0 }, { quoteCount: 2 }, { laborCount: 2 }, { contractStatus: '已下发' },
]) test('withdrawal denies an unassigned actor or ambiguous chain ' + JSON.stringify(options), async () => {
  const { calls, run } = fixture(options)
  await assert.rejects(run())
  assert.equal(calls.some(({ sql }) => sql.startsWith('UPDATE')), false)
})

test('notification persistence failure rolls back withdrawal and can be retried', async () => {
  const failed = fixture({ failNotification: true })
  await assert.rejects(failed.run(), /production_order_notification_failed/)
  assert.equal(failed.calls.some(({ sql }) => sql === 'ROLLBACK'), true)
  assert.equal(failed.calls.some(({ sql }) => sql === 'COMMIT'), false)
  assert.equal((await fixture().run()).workflow_status, '待确认供应商')
})

test('the second recipient failing also rolls back the complete withdrawal', async () => {
  const { calls, run } = fixture({ failPurchaserNotification: true })
  await assert.rejects(run(), /production_order_notification_failed/)
  assert.equal(calls.filter(({ sql }) => sql.includes('INSERT INTO notifications')).length, 2)
  assert.equal(calls.some(({ sql }) => sql === 'COMMIT'), false)
  assert.equal(calls.some(({ sql }) => sql === 'ROLLBACK'), true)
})

test('withdrawal stores one event notification when quoter and purchaser are the same person', async () => {
  const { calls, run } = fixture({ sharedRecipient: true })
  await run()
  const notifications = calls.filter(({ sql }) => sql.includes('INSERT INTO notifications'))
  assert.equal(notifications.length, 1)
  assert.equal(notifications[0]?.params?.[9], 'production.withdraw_submission:order-1:audit-withdrawal:on-current-quoter')
})

test('direct contract path without a labor row can still be withdrawn', async () => {
  const { calls, run } = fixture({ order: { workflow_status: '待合同下单' }, laborCount: 0 })
  assert.equal((await run()).workflow_status, '待确认供应商')
  assert.equal(calls.some(({ sql }) => sql.includes('UPDATE labor_fee_confirmations')), false)
})
