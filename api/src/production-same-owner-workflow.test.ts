import assert from 'node:assert/strict'
import test from 'node:test'
import { productionActionAllowed, productionActionsFor, productionMatchesView, type ProductionWorkflowState } from '../../shared/production-order-workflow.js'
import { productionListStatus } from './production-order-fields.js'
import { productionAssignmentSubmitted, applyProductionVisibility } from './production-order-access.js'

const state: ProductionWorkflowState = {
  createMethod: 'manual', orderType: '大货', voidStatus: null, cadResult: null, sampleResult: null,
  remakeResult: null, shipped: null, contractExportedAt: null, handlerUnionId: 'same',
  orderQuantity: 10, needsCadConfirmation: true,
}

test('matching business and follower values enter supplier step without submitting assignment or CAD', () => {
  for (const workflowStatus of ['待指派跟单员', '待提交CAD', '待确认CAD', '待确认供应商']) {
    const same = { ...state, salespersonUnionId: 'same', workflowStatus }
    assert.equal(productionListStatus({ ...same, voided: false, complete: false }), '待确认供应商', workflowStatus)
    assert.deepEqual(productionActionsFor(same, { canSales: true, canFollow: true }), ['confirm_supplier', 'request_pause', 'void'], workflowStatus)
    assert.equal(productionMatchesView('supplier', same), true, workflowStatus)
    for (const view of ['assign', 'cad_submit', 'cad'] as const) assert.equal(productionMatchesView(view, same), false, view)
    for (const action of ['confirm_order', 'submit_cad', 'confirm_cad'] as const) assert.equal(productionActionAllowed(same, action), false, action)
  }
})

test('same-person entry never rewinds later steps, completed, voided or return confirmation', () => {
  for (const workflowStatus of ['工费确认中', '待合同下单', '待提交模具影像', '待确认样品', '待确认作废', '已完成', '已作废']) {
    const same = { ...state, salespersonUnionId: 'same', workflowStatus }
    assert.equal(productionListStatus({ ...same, voided: workflowStatus === '已作废', complete: workflowStatus === '已完成' }), workflowStatus)
    assert.equal(productionActionAllowed(same, 'confirm_supplier'), false, workflowStatus)
  }
})

test('same-name or missing people never skip initial steps, and follower visibility honors matching field values', () => {
  const different = { ...state, salespersonUnionId: 'other', workflowStatus: '待指派跟单员' }
  assert.equal(productionListStatus({ ...different, voided: false, complete: false }), '待指派跟单员')
  assert.equal(productionActionAllowed(different, 'confirm_supplier'), false)
  assert.equal(productionAssignmentSubmitted('待指派跟单员', 'same', 'same'), true)
  assert.equal(productionAssignmentSubmitted('待指派跟单员', 'other', 'same'), false)
  assert.equal(productionAssignmentSubmitted('待指派跟单员', '', ''), false)
  const conditions: string[] = []
  const values: Array<string | number | string[]> = []
  applyProductionVisibility(conditions, values, ['order_follower'], 'same')
  assert.match(conditions.join(' AND '), /salesperson_union_id/)
})
