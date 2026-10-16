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

test('bulk orders skip sample-only steps and voids expose a confirmation step', () => {
  const bulk = productionWorkflowSteps('待合同下单', '大货')
  assert.equal(bulk.find((step) => step.key === 'contract')?.state, 'current')
  assert.equal(bulk.some((step) => step.key.startsWith('sample-')), false)
  assert.deepEqual(bulk.map((step) => step.key), ['cad-submit', 'cad-review', 'supplier', 'labor', 'contract', 'complete'])
  const voided = productionWorkflowSteps('待确认作废', '样品')
  assert.deepEqual(voided.at(-1), { key: 'void', label: '确认作废', state: 'current' })
})
