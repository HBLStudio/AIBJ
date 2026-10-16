import assert from 'node:assert/strict'
import test from 'node:test'
import { CONTRACT_APPROVAL_HISTORY_ACTIONS, mapContractHistory } from './contract-history.js'

test('contract history keeps only boss approval and withdraw-approval events', () => {
  const history = mapContractHistory(
    [
      { id: 'approve-1', action: 'labor.approve', actor_name: '老板', actor_union_id: 'on-boss', before_status: '未下发', after_status: '未下发', created_at: '2026-10-01T01:00:00.000Z' },
      { id: 'withdraw-review', action: 'labor.withdraw_review', actor_name: '报价员', actor_union_id: 'on-quoter', before_status: '老板审核', after_status: '报价处理', created_at: '2026-10-01T02:00:00.000Z' },
      { id: 'withdraw-approval', action: 'labor.withdraw_approval', actor_name: '老板', actor_union_id: 'on-boss', before_status: '已下发', after_status: '已撤回', created_at: '2026-10-01T03:00:00.000Z' },
    ],
    [],
    [],
  )

  assert.deepEqual(CONTRACT_APPROVAL_HISTORY_ACTIONS, ['labor.approve', 'labor.withdraw_approval'])
  assert.deepEqual(history.approvals.map(({ label, beforeStatus, afterStatus }) => ({ label, beforeStatus, afterStatus })), [
    { label: '老板审核通过', beforeStatus: '未下发', afterStatus: '未下发' },
    { label: '撤回审核通过', beforeStatus: '已下发', afterStatus: '已撤回' },
  ])
})

test('contract history preserves each export status and final amount before/after', () => {
  const history = mapContractHistory(
    [],
    [
      { id: 'export-1', actor_name: '采购员', actor_union_id: 'on-buyer', exported_at: '2026-10-01T04:00:00.000Z', file_name: '合同.xlsx', previous_status: '已变更', next_status: '已下发', downloadable: true },
      { id: 'export-2', actor_name: '采购员', actor_union_id: 'on-buyer', exported_at: '2026-10-01T05:00:00.000Z', file_name: '缺失.xlsx', previous_status: '已下发', next_status: '已下发', downloadable: false },
    ],
    [{ id: 'change-1', actor_name: '报价员', actor_union_id: 'on-quoter', action: 'labor.fields.save', before_final_price: '10.00', before_final_plate_fee: '2.00', after_final_price: '11.00', after_final_plate_fee: '2.00', changed_at: '2026-10-01T05:00:00.000Z' }],
  )

  assert.equal(history.exports[0]?.exporterName, '采购员')
  assert.equal(history.exports[0]?.previousStatus, '已变更')
  assert.equal(history.exports[0]?.nextStatus, '已下发')
  assert.equal(history.exports[0]?.downloadable, true)
  assert.equal(history.exports[1]?.downloadable, false)
  assert.equal(history.changes[0]?.changerName, '报价员')
  assert.equal(history.changes[0]?.beforeFinalPrice, '10.00')
  assert.equal(history.changes[0]?.afterFinalPrice, '11.00')
  assert.equal(history.changes[0]?.beforeFinalPlateFee, '2.00')
  assert.equal(history.changes[0]?.afterFinalPlateFee, '2.00')
})
