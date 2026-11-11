import assert from 'node:assert/strict'
import test from 'node:test'
import { inferProductionWorkflowStatus, mergeInboundWorkflowStatus, productionActionAllowed, productionActionsFor, productionMatchesView, productionNextStatus, type ProductionWorkflowState } from './production-order-workflow.js'
import { productionCurrentTask } from './production-current-task.js'
import { productionWorkflowSteps, productionWorkflowStepEvent } from './production-workflow-steps.js'
import { productionStatusDisplayLabel } from './production-workspace-views.js'

const state: ProductionWorkflowState = {
  createMethod: 'manual', orderType: '大货', voidStatus: null, cadResult: '可生产',
  sampleResult: null, remakeResult: null, shipped: null, contractExportedAt: '2026-11-10',
  handlerUnionId: 'follower', orderQuantity: 10, needsMold: true, workflowStatus: '待提交模具影像',
}

test('mold submission belongs to the follower and cannot skip independent sales review', () => {
  assert.deepEqual(productionActionsFor(state, { canSales: false, canFollow: true }), ['submit_mold_photos'])
  assert.equal(productionActionsFor(state, { canSales: true, canFollow: false }).includes('submit_mold_photos'), false)
  assert.equal(productionNextStatus('submit_mold_photos'), '待确认模具影像')
  assert.equal(productionActionAllowed({ ...state, workflowStatus: '待确认模具影像' }, 'submit_sample_photos'), false)
  assert.equal(productionActionAllowed({ ...state, workflowStatus: '待确认模具影像' }, 'confirm_sample'), false)
  assert.equal(productionNextStatus('confirm_mold'), '待提交样品图')
})

test('mold review is actionable only for sales and has its own view and task', () => {
  const review = { ...state, workflowStatus: '待确认模具影像' }
  assert.equal(productionActionsFor(review, { canSales: true, canFollow: false }).includes('confirm_mold'), true)
  assert.equal(productionActionsFor(review, { canSales: false, canFollow: true }).includes('confirm_mold'), false)
  assert.equal(productionMatchesView('mold_confirm', review), true)
  assert.equal(productionMatchesView('sample', review), false)
  assert.equal(productionCurrentTask({ status: review.workflowStatus, canSales: true, canFollow: false }).primaryAction, 'confirm_mold')
  assert.equal(productionCurrentTask({ status: review.workflowStatus, canSales: false, canFollow: true }).waiting, true)
  assert.equal(productionStatusDisplayLabel(state.workflowStatus!), '跟单提交版种影像')
  assert.equal(productionStatusDisplayLabel(review.workflowStatus), '业务确认版种影像')
})

test('bulk timeline places independent mold review before product capture and omits it without mold', () => {
  const steps = productionWorkflowSteps('待确认模具影像', '大货', { needsMold: true })
  assert.deepEqual(steps.filter((step) => ['mold-media', 'mold-review', 'sample-media', 'sample-review'].includes(step.key)).map((step) => [step.label, step.state]), [
    ['跟单提交版种影像', 'done'], ['业务确认版种影像', 'current'], ['跟单提交产品影像', 'upcoming'], ['业务确认大货', 'upcoming'],
  ])
  for (const [type, needsMold] of [['样品', true], ['大货', false]] as const) {
    assert.equal(productionWorkflowSteps('待提交样品图', type, { needsMold }).some((step) => step.key.startsWith('mold-')), false)
  }
})

test('incoming external updates cannot move a local mold review backwards or past sales confirmation', () => {
  for (const inferred of ['待提交模具影像', '待提交样品图', '待确认样品', '工费确认中'] as const) {
    assert.equal(mergeInboundWorkflowStatus('待确认模具影像', inferred, '可生产'), '待确认模具影像')
  }
})

test('legacy inference requires submission and confirmation stamps rather than attachment existence', () => {
  assert.equal(inferProductionWorkflowStatus({ ...state, workflowStatus: null, hasMoldImages: true }), '待提交模具影像')
  assert.equal(inferProductionWorkflowStatus({ ...state, workflowStatus: null, hasMoldImages: true, moldPhotosSubmittedAt: '2026-11-10' }), '待确认模具影像')
  assert.equal(inferProductionWorkflowStatus({ ...state, workflowStatus: null, moldConfirmedAt: '2026-11-10' }), '待提交样品图')
})

test('old sales mold submissions retain their actual timeline without inventing a separate confirmation', () => {
  const workflowEvents = [{ action: 'production_order.submit_mold_photos', afterStatus: '待确认样品' }]
  for (const status of ['待确认样品', '待重新做判断', '待提交样品图', '已完成', '已作废']) {
    const steps = productionWorkflowSteps(status, '大货', { needsMold: true, workflowEvents })
    assert.equal(steps.find((step) => step.key === 'mold-media')?.label, '业务提交版种影像')
    assert.equal(steps.some((step) => step.key === 'mold-review'), false)
  }
  assert.equal(productionWorkflowSteps('待提交模具影像', '大货', { needsMold: true, workflowEvents })
    .find((step) => step.key === 'mold-media')?.label, '跟单提交版种影像')
  const bulk = productionWorkflowSteps('待确认样品', '大货', { needsMold: true, createMethod: 'sample_to_bulk', workflowEvents: workflowEvents.map((event) => ({ ...event, phase: 'bulk' })) })
  assert.equal(bulk.find((step) => step.key === 'bulk-mold-media')?.label, '业务提交版种影像')
  assert.equal(bulk.some((step) => step.key === 'bulk-mold-review'), false)
})

test('mold timeline actor and timestamp use the latest submission and confirmation in the current phase', () => {
  const workflowEvents = [
    { action: 'production_order.submit_mold_photos', afterStatus: '待确认样品', createdAt: 'old' },
    { action: 'production_order.submit_mold_photos', afterStatus: '待确认模具影像', createdAt: 'new' },
    { action: 'production_order.confirm_mold', afterStatus: '待提交样品图', createdAt: 'first-confirmation' },
    { action: 'production_order.confirm_mold', afterStatus: '待提交样品图', createdAt: 'latest-confirmation' },
  ]
  const steps = productionWorkflowSteps('待提交样品图', '大货', { needsMold: true, workflowEvents })
  assert.equal(productionWorkflowStepEvent(steps.find((step) => step.key === 'mold-media')!, workflowEvents)?.createdAt, 'new')
  assert.equal(productionWorkflowStepEvent(steps.find((step) => step.key === 'mold-review')!, workflowEvents)?.createdAt, 'latest-confirmation')
})
