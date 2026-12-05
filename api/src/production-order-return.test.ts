import assert from 'node:assert/strict'
import test from 'node:test'
import { applyProductionAction } from './production-order-actions.js'

type Call = { sql: string; params?: unknown[] }

function fixture(options: { role?: string; order?: Record<string, unknown>; failUpdate?: boolean; grayEnabled?: boolean } = {}) {
  const calls: Call[] = []
  const role = options.role ?? 'order_follower'
  const order = {
    id: 'order-1', quote_id: null, quote_version: null, created_by: 'user-1',
    feishu_record_id: null, create_method: 'manual', order_type: '样品', void_status: null,
    cad_result: '可生产', sample_result: null, remake_result: null, shipped: '未发货',
    handler_union_id: 'on-current', salesperson_union_id: 'on-sales',
    workflow_status: '待提交CAD', material: '银',
    contract_exported_at: null, contract_previously_issued: false,
    payload: { supplier: '原供应商', needsCadConfirmation: true, cadImages: [{ name: '保留图纸' }] },
    workflow_events: [
      { action: 'production_order.confirm_order', createdAt: '2026-10-28T01:00:00Z', afterStatus: '待提交CAD' },
      { action: 'production_order.submit_cad', createdAt: '2026-10-28T02:00:00Z', beforeStatus: '待提交CAD', afterStatus: '待确认CAD' },
      { action: 'production_order.confirm_cad', createdAt: '2026-10-28T03:00:00Z', cadResult: '可生产', beforeStatus: '待确认CAD', afterStatus: '待确认供应商' },
      { action: 'production_order.confirm_supplier', createdAt: '2026-10-28T04:00:00Z', beforeStatus: '待确认供应商', afterStatus: '工费确认中' },
      { action: 'labor.approve', createdAt: '2026-10-29T01:00:00Z' },
      { action: 'contract.export', createdAt: '2026-10-29T10:00:00Z', beforeStatus: '未下发', afterStatus: '已下发' },
    ],
    ...options.order,
  }
  const client = {
    async query(sql: string, params?: unknown[]) {
      calls.push({ sql, params })
      if (sql.includes('SELECT DISTINCT r.code')) return { rows: params?.[2] !== 'production.return_to_step' || role !== 'production_reader' ? [{ code: role }] : [] }
      if (sql.includes('SELECT po.id, po.feishu_record_id')) return { rows: [order] }
      if (options.failUpdate && sql.startsWith('UPDATE production_orders')) throw new Error('database_temporarily_unavailable')
      if (sql.includes('INSERT INTO audit_logs')) return { rows: [{ id: 'audit-return' }] }
      return { rows: [] }
    },
    release() {},
  }
  const pool = {
    async query(_sql: string, params?: unknown[]) {
      const canAct = params?.[2] !== 'production.return_to_step' || role !== 'production_reader'
      return { rows: canAct ? [{ code: role }] : [] }
    },
    async connect() { return client },
  } as never
  const run = (input: { returnToStatus?: string; reason?: string } = { returnToStatus: '待指派跟单员', reason: '检查图纸' }) => applyProductionAction(
    pool, order.id, { userId: 'user-1', unionId: 'on-current', name: '测试操作人', grayEnabled: options.grayEnabled }, 'return_to_step', input,
  )
  return { calls, order, run }
}

test('CAD reassignment preserves historical financial records and the original CAD audit snapshot', async () => {
  const { calls, order, run } = fixture()
  const result = await run()
  assert.equal((result as Record<string, unknown>).workflow_status, '待指派跟单员')
  const update = calls.find(({ sql }) => sql.startsWith('UPDATE production_orders'))!
  assert.equal(order.payload.supplier, '原供应商')
  assert.deepEqual((update.params?.[1] as Record<string, unknown>).cadImages, [])
  assert.equal(calls.some(({ sql }) => /UPDATE (production_quotes|labor_fee_confirmations|supplier_contracts)/.test(sql)), false)
  assert.equal(calls.some(({ sql }) => /DELETE FROM/.test(sql)), false)
  const audit = calls.find(({ sql }) => sql.includes('INSERT INTO audit_logs'))!
  assert.equal(audit.params?.[2], 'production_order.return_to_step')
  assert.equal((audit.params?.[4] as Record<string, unknown>).status, '待提交CAD')
  assert.equal((audit.params?.[5] as Record<string, unknown>).workflow_status, '待指派跟单员')
  assert.equal((audit.params?.[5] as Record<string, unknown>).reason, '检查图纸')
  assert.deepEqual((audit.params?.[4] as Record<string, unknown>).cadImages, [{ name: '保留图纸' }])
  assert.deepEqual((audit.params?.[5] as Record<string, unknown>).cadImages, [])
  assert.equal(calls.find(({ sql }) => sql.includes('INSERT INTO production_order_comments'))?.params?.[4], 'return_to_step')
  assert.equal(calls.at(-1)?.sql, 'COMMIT')
})

for (const target of [undefined, '', '待提交CAD', '待确认CAD', '待确认供应商', '工费确认中', '待合同下单', '待提交样品图', '待确认样品', '已作废', 'unknown']) {
  test('rejects a non-completed or current return target: ' + String(target), async () => {
    const { calls, run } = fixture()
    await assert.rejects(run({ returnToStatus: target, reason: '检查图纸' }), /production_order_return_target_invalid/)
    assert.equal(calls.some(({ sql }) => sql.startsWith('UPDATE')), false)
    assert.equal(calls.at(-1)?.sql, 'ROLLBACK')
  })
}

test('return requires a nonempty reason', async () => {
  const { calls, run } = fixture()
  await assert.rejects(run({ returnToStatus: '待指派跟单员', reason: '  ' }), /production_order_reason_required/)
  assert.equal(calls.some(({ sql }) => sql.startsWith('UPDATE')), false)
})

for (const role of ['sales', 'design_dev', 'quoter', 'super_admin']) {
  test('return accepts an authorized ' + role + ' actor', async () => {
    const { run } = fixture({ role, grayEnabled: true, order: { salesperson_union_id: 'on-current', handler_union_id: 'other-follower' } })
    assert.equal((await run() as Record<string, unknown>).workflow_status, '待指派跟单员')
  })
}

test('readonly and unrelated users cannot return a record', async () => {
  await assert.rejects(fixture({ role: 'design_dev', order: { salesperson_union_id: 'on-other', handler_union_id: 'on-other' } }).run(), /production_order_not_found/)
  await assert.rejects(fixture({ role: 'quoter', order: { salesperson_union_id: 'on-other', handler_union_id: 'on-other' } }).run(), /production_order_not_found/)
  await assert.rejects(fixture({ role: 'production_reader' }).run(), /production_order_action_forbidden/)
  await assert.rejects(fixture({ order: { handler_union_id: 'on-other' } }).run(), /production_order_not_found/)
})

test('a bulk copy cannot return into its source sample order phases', async () => {
  const { calls, run } = fixture({ order: { create_method: 'sample_to_bulk', workflow_status: '待合同下单', order_type: '大货' } })
  await assert.rejects(run(), /production_order_action_forbidden/)
  assert.equal(calls.some(({ sql }) => sql.startsWith('UPDATE')), false)
})

test('a database failure rolls back the return transaction', async () => {
  const { calls, run } = fixture({ failUpdate: true })
  await assert.rejects(run(), /database_temporarily_unavailable/)
  assert.equal(calls.at(-1)?.sql, 'ROLLBACK')
  assert.equal(calls.some(({ sql }) => sql === 'COMMIT'), false)
})

test('CAD reassignment queues mirror clears without deleting attachment history', async () => {
  const { calls, run } = fixture({ order: { feishu_record_id: 'rec-cad' } })
  await run()
  const mirror = calls.find(({ sql }) => sql.includes('INSERT INTO outbox_messages'))
  assert.deepEqual((mirror?.params?.[1] as { fields: unknown }).fields, {
    CAD图: [], 业务确认CAD结果: null, 业务确认CAD图时间: null,
  })
  assert.equal(calls.some(({ sql }) => /DELETE FROM/.test(sql)), false)
  assert.equal(calls.at(-1)?.sql, 'COMMIT')
})

test('a repeated CAD return is rejected after reaching business assignment', async () => {
  const { calls, run } = fixture({ role: 'sales', order: { workflow_status: '待指派跟单员', salesperson_union_id: 'on-current' } })
  await assert.rejects(run(), /production_order_action_forbidden/)
  assert.equal(calls.some(({ sql }) => sql.startsWith('UPDATE')), false)
  assert.equal(calls.at(-1)?.sql, 'ROLLBACK')
})

test('return for reassignment clears old CAD and confirmation facts inside the transaction', async () => {
  const { calls, run } = fixture({ order: {
    workflow_status: '待提交CAD', cad_result: '重画', contract_exported_at: null, contract_previously_issued: false,
    payload: { needsCadConfirmation: true, cadImages: [{ asset_id: 'old-cad', name: 'old.pdf' }], cadSubmittedAt: '2026-11-01T01:00:00Z', fields: { CAD图: [{ file_token: 'old-remote-cad' }], 业务确认CAD结果: '重画', 业务确认CAD图时间: 1 } },
  } })
  const result = await run({ returnToStatus: '待指派跟单员', reason: '请重新指派跟单员' }) as Record<string, unknown>
  assert.equal(result.workflow_status, '待指派跟单员')
  assert.equal(result.cad_result, null)
  assert.equal(result.cad_confirmed_at, null)
  const payload = calls.find(({ sql }) => sql.startsWith('UPDATE production_orders'))?.params?.[1] as Record<string, unknown>
  assert.deepEqual(payload.cadImages, [])
  assert.equal(payload.cadSubmittedAt, undefined)
  assert.deepEqual((payload.fields as Record<string, unknown>).CAD图, [])
  assert.equal((payload.fields as Record<string, unknown>).业务确认CAD结果, null)
  assert.equal((payload.fields as Record<string, unknown>).业务确认CAD图时间, null)
  assert.equal(calls.at(-1)?.sql, 'COMMIT')
})

for (const workflow_status of ['待确认CAD', '待确认供应商', '工费确认中', '待合同下单', '待提交模具影像', '待提交样品图', '待确认样品', '待重新做判断']) {
  test('production return rejects the non-CAD-submission stage ' + workflow_status, async () => {
    const { calls, run } = fixture({ order: { workflow_status } })
    await assert.rejects(run({ returnToStatus: '待指派跟单员', reason: '不允许通用退回' }), /production_order_action_forbidden/)
    assert.equal(calls.some(({ sql }) => sql.startsWith('UPDATE')), false)
  })
}
