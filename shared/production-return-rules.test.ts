import assert from 'node:assert/strict'
import test from 'node:test'
import { PRODUCTION_WORKFLOW_STATUSES, productionActionAllowed, productionNextStatus } from './production-order-workflow.js'
import { productionWorkflowReturnTargets } from './production-workflow-steps.js'

const state = {
  createMethod: 'manual', orderType: '样品', voidStatus: null, cadResult: '可生产',
  sampleResult: null, remakeResult: null, shipped: null, contractExportedAt: null,
  handlerUnionId: 'on-follower', orderQuantity: 1, needsCadConfirmation: true,
}

test('production return is limited to CAD submission back to business assignment', () => {
  for (const workflowStatus of PRODUCTION_WORKFLOW_STATUSES) {
    assert.equal(productionActionAllowed({ ...state, workflowStatus }, 'return_to_step'), workflowStatus === '待提交CAD', workflowStatus)
    assert.deepEqual(productionWorkflowReturnTargets(workflowStatus, '样品').map((target) => target.status), workflowStatus === '待提交CAD' ? ['待指派跟单员'] : [], workflowStatus)
  }
  assert.equal(productionActionAllowed({ ...state, workflowStatus: '待提交CAD', needsCadConfirmation: false }, 'return_to_step'), false)
  assert.deepEqual(productionWorkflowReturnTargets('待提交CAD', '样品', { needsCadConfirmation: false }), [])
  assert.deepEqual(productionWorkflowReturnTargets('待提交CAD', '大货', { createMethod: 'sample_to_bulk' }), [])
  assert.equal(productionNextStatus('return_to_step', '待指派跟单员'), '待指派跟单员')
  for (const target of ['待提交CAD', '待确认CAD', '待确认供应商', '工费确认中', '待合同下单']) {
    assert.equal(productionNextStatus('return_to_step', target), null, target)
  }
})
