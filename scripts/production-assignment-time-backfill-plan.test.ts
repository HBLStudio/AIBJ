import assert from 'node:assert/strict'
import test from 'node:test'
import { planProductionAssignmentTimeBackfill as plan } from './production-assignment-time-backfill-plan.js'
const base = { id: 'order', created_at: '2026-11-01T01:02:03.123456+08:00', workflow_status: '待指派跟单员', create_method: 'manual', payload: {} }
test('only a completed assignment node allows backfill, irrespective of selected or cleared handler', () => {
  assert.equal(plan({ ...base, payload: { handlerId: 'person' } }, null, []), null)
  assert.equal(plan({ ...base, payload: { handlerId: 'person' } }, null, [{ action: 'production_order.save_handler', after_value: { workflow_status: '待指派跟单员', handler_union_id: 'person' } }]), null)
  const result = plan({ ...base, workflow_status: '待确认供应商' }, null, [])
  assert.deepEqual(result, { assignedAt: base.created_at, timeSource: 'creation_time', backfillVersion: 1 })
  assert.deepEqual(plan({ ...base, payload: { handlerId: null } }, null, [{ action: 'production_order.confirm_order', after_value: { workflow_status: '待提交CAD' } }]), result)
  assert.equal(plan({ ...base, workflow_status: '待确认供应商' }, '2026-11-03T00:00:00Z', []), null)
})
test('void and return need past completed-node evidence; unrelated or correction actions cannot invent it', () => {
  for (const status of ['已作废', '待确认作废', '待指派跟单员']) {
    const row = { ...base, workflow_status: status }
    assert.equal(plan(row, null, []), null)
    assert.ok(plan(row, null, [{ action: 'production_order.void', before_value: { status: '待确认供应商' } }]))
    assert.equal(plan(row, null, [{ action: 'production_order.void', before_value: { status: '待指派跟单员' } }]), null)
    assert.equal(plan(row, null, [{ action: 'unrelated.action', after_value: { status: '已完成' } }]), null)
    assert.equal(plan(row, null, [{ action: 'production_order.assignment_time_backfill', after_value: { status: '已完成' } }]), null)
  }
})
test('deleted, external, Excel, labor-only entry, invalid creation and unknown stages stay outside correction', () => {
  for (const extra of [{ deleted_at: '2026-11-02' }, { create_method: 'excel' }, { payload: { productionFlow: 'feishu' } }, { payload: { workflowEntry: 'labor' } }, { created_at: 'broken' }]) {
    assert.equal(plan({ ...base, workflow_status: '待提交CAD', ...extra }, null, []), null)
  }
  assert.equal(plan({ ...base, workflow_status: '未知阶段' }, null, []), null)
})
