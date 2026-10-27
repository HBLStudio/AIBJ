import assert from 'node:assert/strict'
import test from 'node:test'
import { productionDetailWorkflowSteps } from './productionWorkflowPreview'
import type { ProductionDetail } from './productionWorkspaceTypes'

function detail(overrides: Partial<ProductionDetail> = {}): ProductionDetail {
  return {
    id: 'preview-test', status: '待指派跟单员', orderType: '样品', createMethod: 'manual',
    payload: { needsCadConfirmation: true, needsMold: false }, workflowEvents: [],
    ...overrides,
  } as ProductionDetail
}

test('preview uses saved values when absent and accepts explicit false CAD and mold choices', () => {
  const saved = detail({ orderType: '大货', payload: { needsCadConfirmation: true, needsMold: true } })
  const keys = (preview?: Parameters<typeof productionDetailWorkflowSteps>[1]) => productionDetailWorkflowSteps(saved, preview).map((step) => step.key)
  assert.ok(keys().includes('mold-media'))
  assert.ok(keys().includes('cad-submit'))
  const changed = keys({ needsCadConfirmation: false, needsMold: false })
  assert.ok(!changed.includes('cad-submit') && !changed.includes('cad-review') && !changed.includes('mold-media'))
  assert.deepEqual(saved.payload, { needsCadConfirmation: true, needsMold: true })
})

test('order type preview updates confirmation label and suppresses mold for samples', () => {
  const saved = detail()
  const steps = productionDetailWorkflowSteps(saved, { orderType: '大货', needsMold: true })
  assert.ok(steps.some((step) => step.key === 'mold-media'))
  assert.equal(steps.find((step) => step.key === 'sample-review')?.label, '业务确认大货')
  assert.equal(steps.find((step) => step.state === 'current')?.key, 'handler-assign')
  assert.equal(saved.orderType, '样品')
})

test('unanswered choices do not pretend CAD is skipped or mold is required', () => {
  const steps = productionDetailWorkflowSteps(detail(), { orderType: null, needsCadConfirmation: null, needsMold: null })
  assert.ok(steps.some((step) => step.key === 'cad-submit'))
  assert.ok(!steps.some((step) => step.key === 'mold-media' || step.key === 'sample-review'))
})

test('labor selection removes and restores only the current phase labor step', () => {
  const saved = detail({ status: '待确认供应商', orderType: '大货', createMethod: 'sample_to_bulk' })
  const skipped = productionDetailWorkflowSteps(saved, { needLaborConfirmation: false })
  assert.ok(!skipped.some((step) => step.key === 'bulk-labor'))
  assert.equal(skipped.find((step) => step.key === 'labor')?.state, 'done')
  assert.equal(skipped.find((step) => step.key === 'bulk-supplier')?.state, 'current')
  const required = productionDetailWorkflowSteps(saved, { needLaborConfirmation: true })
  assert.equal(required.filter((step) => step.key.endsWith('labor')).length, 2)
})

test('saved skip choice is respected until an explicit labor selection overrides it', () => {
  const saved = detail({ status: '待确认供应商', payload: { skipLaborConfirmation: true } })
  assert.ok(!productionDetailWorkflowSteps(saved, { needLaborConfirmation: null }).some((step) => step.key === 'labor'))
  assert.ok(productionDetailWorkflowSteps(saved, { needLaborConfirmation: true }).some((step) => step.key === 'labor'))
  for (const payload of [null, []]) assert.doesNotThrow(() => productionDetailWorkflowSteps(detail({ payload })))
})
