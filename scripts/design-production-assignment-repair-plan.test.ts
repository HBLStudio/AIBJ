import assert from 'node:assert/strict'
import test from 'node:test'
import { planDesignProductionAssignment, type DesignAssignmentRow } from './design-production-assignment-repair-plan.js'

const row: DesignAssignmentRow = {
  id: 'order', created_by: 'designer-user', salesperson_union_id: 'on_designer', handler_union_id: null,
  create_method: 'quote_system', workflow_status: '待指派跟单员', feishu_record_id: null,
  deleted_at: null, void_status: null,
  payload: { productionFlow: 'local', handlerId: null, sku: '0', productionRequirements: '要求\n第二行',
    cadImages: [], orderQuantity: 0, followerSku: '', finalConfirmationImages: [], workflowChoicesDeferred: true },
}
const evidence = { activeDesigner: true, localEnabled: true, salespersonUserId: 'designer-user', relatedCount: 0,
  history: [{ action: 'production_order.create' }, { action: 'production_order.save_assignment_draft' }] }

test('repairs screenshot legacy unassigned orders without changing saved business or follower fields', () => {
  const before = structuredClone(row)
  const plan = planDesignProductionAssignment(row, evidence)!
  assert.equal(plan.handler_union_id, row.salesperson_union_id)
  assert.equal(plan.workflow_status, '待确认供应商')
  assert.deepEqual(plan.payload, { ...row.payload, handlerId: row.salesperson_union_id })
  assert.deepEqual(row, before)
  assert.equal(planDesignProductionAssignment({ ...row, ...plan }, evidence), null, 'repeat is a no-op')
})

test('preserves latest saved field edits while repairing only unassigned owner and workflow', () => {
  const current = { ...row, payload: { ...row.payload, followerSku: '本人补填', orderQuantity: 30 } }
  const plan = planDesignProductionAssignment(current, { ...evidence, history: [...evidence.history, { action: 'production_order.fields.save' }] })!
  assert.deepEqual(plan.payload, { ...current.payload, handlerId: row.salesperson_union_id })
})

for (const [label, patch] of Object.entries({
  'already assigned to someone else': { handler_union_id: 'on_other' },
  'already assigned to self': { handler_union_id: 'on_designer' },
  'payload assignment exists': { payload: { ...row.payload, handlerId: 'on_other' } },
  'manual source': { create_method: 'manual' },
  'external source': { feishu_record_id: 'record' },
  'external flow': { payload: { productionFlow: 'feishu' } },
  'deleted': { deleted_at: '2026-11-12' },
  'void pending': { void_status: '申请作废' },
  'different creator': { created_by: 'other-user' },
  'old identity format': { salesperson_union_id: 'ou_invalid' },
})) test(`preserves ${label}`, () => assert.equal(planDesignProductionAssignment({ ...row, ...patch }, evidence), null))

for (const status of ['待确认供应商', '工费确认中', '待合同下单', '已完成', '已作废', '退货']) {
  test(`never resets ${status}`, () => assert.equal(planDesignProductionAssignment({ ...row, workflow_status: status }, evidence), null))
}
for (const patch of [{ activeDesigner: false }, { localEnabled: false }, { relatedCount: 1 },
  { history: [] }, { history: [...evidence.history, { action: 'production_order.return_to_step' }] },
  { history: [...evidence.history, { action: 'production_order.save_handler' }] }]) {
  test(`refuses unsafe evidence ${JSON.stringify(patch)}`, () => assert.equal(planDesignProductionAssignment(row, { ...evidence, ...patch }), null))
}
