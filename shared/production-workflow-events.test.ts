import assert from 'node:assert/strict'
import test from 'node:test'
import { productionStepDescription, productionWorkflowStepEvent, productionWorkflowSteps } from './production-workflow-steps.js'

const event = (action: string, actorName: string, extra: { phase?: 'sample' | 'bulk'; beforeStatus?: string; afterStatus?: string; cadResult?: string; remakeResult?: string } = {}) => ({
  action, actorName, createdAt: '2026-10-24T08:00:00Z', ...extra,
})

test('withdrawal starts a new supplier and approval round without reusing previous approval', () => {
  const cad = event('production_order.confirm_cad', '原业务员', { cadResult: '可生产' })
  const oldSupplier = event('production_order.confirm_supplier', '原跟单员')
  const oldApproval = event('labor.approve', '原审核人')
  const withdrawal = event('production_order.withdraw_submission', '撤回跟单员')
  const events = [cad, oldSupplier, oldApproval, withdrawal]
  const steps = productionWorkflowSteps('待确认供应商', '大货', { workflowEvents: events })
  const supplier = steps.find((step) => step.key === 'supplier')!
  const labor = steps.find((step) => step.key === 'labor')!
  assert.equal(supplier.state, 'current')
  assert.equal(labor.state, 'upcoming')
  assert.equal(productionWorkflowStepEvent(supplier, events), undefined)
  assert.equal(productionWorkflowStepEvent(labor, events), undefined)
  assert.equal(productionWorkflowStepEvent(steps.find((step) => step.key === 'cad-review')!, events), cad)
  const newSupplier = event('production_order.confirm_supplier', '重新确认人')
  const newApproval = event('labor.approve', '重新审核人')
  assert.equal(productionWorkflowStepEvent(supplier, [...events, newSupplier]), newSupplier)
  assert.equal(productionWorkflowStepEvent(labor, [...events, newSupplier]), undefined)
  assert.equal(productionWorkflowStepEvent(labor, [...events, newSupplier, newApproval]), newApproval)
})

test('contract progress keeps the last real issue rather than a later repeat export', () => {
  const step = productionWorkflowSteps('待提交样品图', '样品').find((item) => item.key === 'contract')!
  const issued = event('contract.export', '下单人', { beforeStatus: '未下发', afterStatus: '已下发' })
  const reissued = event('contract.export', '重新下发人', { beforeStatus: '已变更', afterStatus: '已下发' })
  const download = event('contract.export', '下载人', { beforeStatus: '已下发', afterStatus: '已下发' })
  assert.equal(productionWorkflowStepEvent(step, [issued, download]), issued)
  assert.equal(productionWorkflowStepEvent(step, [issued, reissued, download]), reissued)
})

test('updating labor hides later nodes until reissue and starts new media and approval progress', () => {
  const oldApproval = event('labor.approve', '原审核人')
  const oldIssue = event('contract.export', '原下发人', { beforeStatus: '未下发', afterStatus: '已下发' })
  const oldMedia = event('production_order.submit_sample_photos', '原跟单员')
  const reset = event('production_order.contract_update_labor', '采购员')
  const events = [oldApproval, oldIssue, oldMedia, reset]
  const processing = productionWorkflowSteps('工费确认中', '大货', { workflowEvents: events })
  const labor = processing.find((step) => step.key === 'labor')!
  assert.equal(labor.state, 'current')
  assert.equal(productionWorkflowStepEvent(labor, events), undefined)
  assert.equal(processing.some((step) => step.key === 'sample-media'), false)
  const approval = event('labor.approve', '重新审核人')
  const pending = productionWorkflowSteps('待合同下单', '大货', { workflowEvents: [...events, approval] })
  assert.equal(pending.find((step) => step.key === 'contract')?.state, 'current')
  assert.equal(pending.some((step) => step.key === 'sample-media'), false)
  const reissue = event('contract.export', '重新下发人', { beforeStatus: '已变更', afterStatus: '已下发' })
  const currentEvents = [...events, approval, reissue]
  const media = productionWorkflowSteps('待提交样品图', '大货', { workflowEvents: currentEvents }).find((step) => step.key === 'sample-media')!
  assert.equal(media.state, 'current')
  assert.equal(productionWorkflowStepEvent(media, currentEvents), undefined)
  assert.equal(productionWorkflowStepEvent(labor, currentEvents), approval)
})

test('sample and bulk nodes only use their own phase events', () => {
  const steps = productionWorkflowSteps('待合同下单', '大货', { createMethod: 'sample_to_bulk' })
  const sample = event('production_order.confirm_supplier', '样品跟单', { phase: 'sample' })
  const bulk = event('production_order.confirm_supplier', '大货跟单', { phase: 'bulk' })
  const sampleStep = steps.find((step) => step.key === 'supplier')!
  const bulkStep = steps.find((step) => step.key === 'bulk-supplier')!
  assert.equal(sampleStep.phase, 'sample')
  assert.equal(bulkStep.phase, 'bulk')
  assert.equal(productionWorkflowStepEvent(sampleStep, [sample, bulk]), sample)
  assert.equal(productionWorkflowStepEvent(bulkStep, [sample, bulk]), bulk)
  assert.equal(productionWorkflowStepEvent(sampleStep, [bulk]), undefined)
})

test('a void applicant cannot be shown as the pending follower confirmer', () => {
  const request = event('production_order.void', '申请业务员', { beforeStatus: '待确认CAD', afterStatus: '待确认作废' })
  const steps = productionWorkflowSteps('待确认作废', '样品', { workflowEvents: [request] })
  assert.equal(productionWorkflowStepEvent(steps.at(-1)!, [request]), undefined)
  assert.equal(steps.some((step) => step.key === 'cad-review'), false)
  const application = steps.find((step) => step.key === 'void-request')!
  assert.ok(application)
  assert.equal(productionWorkflowStepEvent(application, [request]), request)
  assert.equal(application.tone, 'warning')
  const confirmed = event('production_order.confirm_void', '确认跟单员')
  const terminal = productionWorkflowSteps('已作废', '样品', { workflowEvents: [request, confirmed] }).at(-1)!
  assert.equal(productionWorkflowStepEvent(terminal, [request, confirmed]), confirmed)
})

test('direct void at assignment has no imaginary CAD or follower approval', () => {
  const direct = event('production_order.void', '直接作废业务员', { beforeStatus: '待指派跟单员', afterStatus: '已作废' })
  const steps = productionWorkflowSteps('已作废', '样品', { workflowEvents: [direct] })
  assert.deepEqual(steps.map((step) => step.key), ['void'])
  assert.equal(productionWorkflowStepEvent(steps[0], [direct]), direct)
})

test('independent void at later stages keeps CAD confirmation unchanged', () => {
  const cad = event('production_order.confirm_cad', 'CAD业务员', { cadResult: '可生产' })
  const request = event('production_order.void', '申请业务员', { beforeStatus: '待合同下单', afterStatus: '待确认作废' })
  const steps = productionWorkflowSteps('待确认作废', '样品', { cadResult: '可生产', workflowEvents: [cad, request] })
  const review = steps.find((step) => step.key === 'cad-review')!
  assert.equal(productionWorkflowStepEvent(review, [cad, request]), cad)
  assert.equal(review.tone, undefined)
  assert.equal(productionWorkflowStepEvent(steps.find((step) => step.key === 'void-request')!, [cad, request]), request)
})

test('media and review events are also isolated across sample and bulk phases', () => {
  const steps = productionWorkflowSteps('已完成', '大货', { createMethod: 'sample_to_bulk' })
  for (const [key, action] of [['sample-media', 'production_order.submit_sample_photos'], ['sample-review', 'production_order.confirm_sample'], ['contract', 'contract.export']] as const) {
    const sample = event(action, '样品操作人', { phase: 'sample' })
    const bulk = event(action, '大货操作人', { phase: 'bulk' })
    const sourceStep = steps.find((step) => step.key === key)!
    const currentStep = steps.find((step) => step.key === 'bulk-' + key)!
    assert.equal(productionWorkflowStepEvent(sourceStep, [sample, bulk]), sample)
    assert.equal(productionWorkflowStepEvent(currentStep, [sample, bulk]), bulk)
    assert.equal(productionWorkflowStepEvent(sourceStep, [bulk]), undefined)
    assert.equal(productionWorkflowStepEvent(currentStep, [sample]), undefined)
  }
})

test('a confirmed return belongs to the terminal node instead of business sample review', () => {
  const review = event('production_order.confirm_sample', '业务员')
  const returned = event('production_order.confirm_remake', '退货跟单', { remakeResult: '确认退货', afterStatus: '已作废' })
  const steps = productionWorkflowSteps('已作废', '样品', { workflowEvents: [review, returned] })
  assert.equal(productionWorkflowStepEvent(steps.find((step) => step.key === 'sample-review')!, [review, returned]), review)
  assert.equal(productionWorkflowStepEvent(steps.at(-1)!, [review, returned]), returned)
})

test('a pending remake step never uses a prior business confirmation as its operator', () => {
  const review = event('production_order.confirm_sample', '业务员')
  const step = productionWorkflowSteps('待重新做判断', '样品', {
    workflowEvents: [event('production_order.confirm_sample', '业务员', { sampleResult: '重新做' })],
  }).find((item) => item.key === 'sample-remake')!
  assert.equal(productionWorkflowStepEvent(step, [review]), undefined)
})

test('repeated sample nodes map to the matching cycle event', () => {
  const events = [
    event('production_order.submit_sample_photos', '第一次跟单'),
    event('production_order.confirm_sample', '第一次业务', { sampleResult: '重新做' }),
    event('production_order.confirm_remake', '确认重做跟单', { remakeResult: '可以重新提供样品' }),
    event('production_order.submit_sample_photos', '第二次跟单'),
    event('production_order.confirm_sample', '第二次业务'),
  ]
  const steps = productionWorkflowSteps('待确认样品', '样品', { workflowEvents: events })
  assert.equal(productionWorkflowStepEvent(steps.find((step) => step.key === 'sample-review')!, events)?.actorName, '第一次业务')
  assert.equal(productionWorkflowStepEvent(steps.find((step) => step.key === 'sample-remake')!, events)?.actorName, '确认重做跟单')
  assert.equal(productionWorkflowStepEvent(steps.find((step) => step.key === 'sample-media-2')!, events)?.actorName, '第二次跟单')
  assert.equal(productionWorkflowStepEvent(steps.find((step) => step.key === 'sample-review-2')!, events)?.actorName, '第二次业务')
})

test('source events cannot advance the current bulk phase when an order is voided', () => {
  const sourceReview = event('production_order.confirm_sample', '样品业务员', { phase: 'sample' })
  const steps = productionWorkflowSteps('已作废', '大货', { createMethod: 'sample_to_bulk', workflowEvents: [sourceReview] })
  assert.equal(steps.some((step) => step.key.startsWith('bulk-')), false)
  assert.equal(steps.filter((step) => step.phase === 'sample').length, 8)
})

test('each sample to bulk phase uses its own labor skip decision', () => {
  for (const sourceSkipLaborConfirmation of [false, true]) {
    for (const skipLaborConfirmation of [false, true]) {
      const steps = productionWorkflowSteps('待合同下单', '大货', { createMethod: 'sample_to_bulk', skipLaborConfirmation, sourceSkipLaborConfirmation })
      assert.equal(steps.some((step) => step.key === 'labor'), !sourceSkipLaborConfirmation)
      assert.equal(steps.some((step) => step.key === 'bulk-labor'), !skipLaborConfirmation)
    }
  }
})

test('a plain CAD audit uses its actual result and retains its operator', () => {
  const cad = event('production_order.confirm_cad', 'CAD业务员', { cadResult: '作废' })
  const steps = productionWorkflowSteps('待确认作废', '样品', { workflowEvents: [cad] })
  const step = steps.find((item) => item.key === 'cad-review')!
  assert.equal(step.tone, 'warning')
  assert.equal(step.marker, 'x')
  assert.equal(productionWorkflowStepEvent(step, [cad]), cad)
})

test('legacy CAD result suffixes also match the operator and timestamp', () => {
  const cad = event('production_order.confirm_cad:作废', '历史业务员')
  const step = productionWorkflowSteps('待确认作废', '样品', { workflowEvents: [cad] }).find((item) => item.key === 'cad-review')!
  assert.equal(productionWorkflowStepEvent(step, [cad]), cad)
})

test('a legacy plain audit can use a saved void result without marking normal approvals as void', () => {
  const cad = event('production_order.confirm_cad', '业务员')
  for (const cadResult of ['作废', '可生产']) {
    const step = productionWorkflowSteps('已作废', '样品', { cadResult, workflowEvents: [cad] }).find((item) => item.key === 'cad-review')!
    assert.equal(step.tone === 'danger', cadResult === '作废')
  }
})

test('skipping labor does not claim that labor review was approved', () => {
  assert.doesNotMatch(productionStepDescription('待合同下单', '大货', { skipLaborConfirmation: true }), /已通过|审核已完成/)
  assert.match(productionStepDescription('待合同下单', '大货', { skipLaborConfirmation: true }), /跳过/)
  assert.match(productionStepDescription('待合同下单', '大货'), /审核已通过/)
})
