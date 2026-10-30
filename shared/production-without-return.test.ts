import assert from 'node:assert/strict'
import test from 'node:test'
import { productionCurrentTask } from './production-current-task.js'
import { productionWorkflowSteps } from './production-workflow-steps.js'
import { PRODUCTION_WORKFLOW_STATUSES, isProductionAction, productionActionsFor, productionNextStatus, productionStatusAfterContractExport } from './production-order-workflow.js'
import { PRODUCTION_VIEWS, productionStatusDisplayLabel, productionViewSql } from './production-workspace-views.js'

test('sample and bulk go directly from contract or remake to media submission', () => {
  for (const orderType of ['样品', '大货']) {
    assert.equal(productionStatusAfterContractExport(orderType), '待提交样品图')
    const steps = productionWorkflowSteps('待提交样品图', orderType)
    assert.equal(steps.length, 9)
    assert.equal(steps.some((step) => step.key === 'sample-return'), false)
    assert.equal(steps.find((step) => step.state === 'current')?.key, 'sample-media')
  }
  assert.equal(productionNextStatus('confirm_remake', '可以重新提供样品'), '待提交样品图')
  assert.equal(isProductionAction('mark_sample_returned'), false)
  assert.equal((PRODUCTION_WORKFLOW_STATUSES as readonly string[]).includes('待寄回样品'), false)
  assert.equal((PRODUCTION_VIEWS as readonly string[]).includes('product_return'), false)
})

test('legacy pending-return orders retain media submission and explicit workflow return', () => {
  const task = productionCurrentTask({ status: '待寄回样品', orderType: '大货', canFollow: true, canSales: false })
  assert.equal(task.primaryAction, 'submit_sample_photos')
  assert.equal(task.needsFiles, 'sample')
  assert.equal(productionStatusDisplayLabel('待寄回样品', '大货'), '跟单提交产品影像')
  assert.equal(productionWorkflowSteps('待寄回样品', '大货').find((step) => step.state === 'current')?.key, 'sample-media')
  assert.deepEqual(productionActionsFor({
    createMethod: 'manual', orderType: '大货', workflowStatus: '待寄回样品',
    voidStatus: null, cadResult: '可生产', sampleResult: null, remakeResult: null,
    shipped: null, contractExportedAt: '2026-10-23', handlerUnionId: 'follower', orderQuantity: 1,
  }, { canFollow: true, canSales: false }), ['return_to_step', 'submit_sample_photos'])
  assert.match(productionViewSql('product_media'), /待寄回样品/)
})
