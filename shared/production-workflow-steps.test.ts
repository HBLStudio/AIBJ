import assert from 'node:assert/strict'
import test from 'node:test'
import { productionStepDescription, productionWorkflowSteps } from './production-workflow-steps.js'

test('production step progress distinguishes a current sample upload from completed steps', () => {
  const steps = productionWorkflowSteps('待提交样品图', '样品')
  assert.equal(steps.find((step) => step.key === 'cad-submit')?.state, 'done')
  assert.equal(steps.find((step) => step.key === 'sample-return')?.state, 'done')
  assert.equal(steps.find((step) => step.key === 'sample-media')?.state, 'current')
  assert.equal(steps.find((step) => step.key === 'sample-review')?.state, 'upcoming')
  assert.match(productionStepDescription('待提交样品图'), /手机.*照片和视频/)
})

test('assigned orders without CAD still show the required CAD steps', () => {
  const direct = productionWorkflowSteps('待确认供应商', '样品', { hasCadImages: false })
  assert.deepEqual(direct.map((step) => step.key), ['handler-assign', 'cad-submit', 'cad-review', 'supplier', 'labor', 'contract', 'sample-return', 'sample-media', 'sample-review', 'complete'])
  assert.equal(direct.find((step) => step.key === 'supplier')?.state, 'current')
})

test('sample-to-bulk copies keep the CAD path skipped', () => {
  const bulk = productionWorkflowSteps('待确认供应商', '大货', { createMethod: 'sample_to_bulk', hasCadImages: false, cadResult: '可生产' })
  assert.deepEqual(bulk.map((step) => step.key), ['handler-assign', 'supplier', 'labor', 'contract', 'sample-return', 'sample-media', 'sample-review', 'complete'])
})

test('saved CAD result keeps the completed CAD path visible', () => {
  const withCad = productionWorkflowSteps('待确认供应商', '样品', { cadResult: '可生产' })
  assert.equal(withCad.find((step) => step.key === 'cad-submit')?.state, 'done')
  assert.equal(withCad.find((step) => step.key === 'cad-review')?.state, 'done')
})

test('CAD audit events keep CAD steps visible even when attachments are unavailable', () => {
  const withHistory = productionWorkflowSteps('待确认供应商', '样品', {
    hasCadImages: false,
    workflowEvents: [{ action: 'production_order.confirm_cad' }],
  })
  assert.equal(withHistory.find((step) => step.key === 'cad-submit')?.state, 'done')
  assert.equal(withHistory.find((step) => step.key === 'cad-review')?.state, 'done')
})

test('labor workflow uses review terminology', () => {
  assert.equal(productionWorkflowSteps('工费确认中', '样品').find((step) => step.key === 'labor')?.label, '等待工费审核')
  assert.match(productionStepDescription('工费确认中'), /工费审核工作台/)
  assert.match(productionStepDescription('待合同下单'), /工费审核已通过/)
})

test('bulk orders continue through the product return, media, and confirmation steps', () => {
  const bulk = productionWorkflowSteps('待合同下单', '大货')
  assert.equal(bulk.find((step) => step.key === 'contract')?.state, 'current')
  assert.equal(bulk.find((step) => step.key === 'sample-return')?.label, '跟单寄回大货')
  assert.equal(bulk.find((step) => step.key === 'sample-media')?.label, '跟单提交大货影像')
  assert.equal(bulk.find((step) => step.key === 'sample-review')?.label, '业务确认大货')
  assert.deepEqual(bulk.map((step) => step.key), ['handler-assign', 'cad-submit', 'cad-review', 'supplier', 'labor', 'contract', 'sample-return', 'sample-media', 'sample-review', 'complete'])
  assert.match(productionStepDescription('待提交样品图', '大货'), /大货照片和视频/)
})

test('voids expose a confirmation step', () => {
  const voided = productionWorkflowSteps('待确认作废', '样品')
  assert.deepEqual(voided.at(-1), { key: 'void', label: '跟单确认作废', state: 'current' })
})

test('remake uses the follower role and remains the current review step', () => {
  const steps = productionWorkflowSteps('待重新做判断', '样品')
  assert.deepEqual(steps.find((step) => step.state === 'current'), { key: 'sample-review', label: '跟单重做判断', state: 'current' })
  assert.equal(steps.find((step) => step.key === 'sample-media')?.state, 'done')
  assert.equal(steps.find((step) => step.key === 'complete')?.state, 'upcoming')
})
