import assert from 'node:assert/strict'
import test from 'node:test'
import { productionWorkflowSteps } from './production-workflow-steps.js'
import { productionNeedsCadConfirmation } from './production-entry.js'

test('direct labor starts at labor and retains normal sample and bulk nodes', () => {
  for (const type of ['样品', '大货']) {
    const steps = productionWorkflowSteps('工费确认中', type, { workflowEntry: 'labor', needsMold: true })
    assert.equal(steps[0].key, 'labor')
    assert.equal(steps[0].state, 'current')
    assert.equal(steps.some((step) => step.key === 'contract'), true)
    assert.equal(steps.some((step) => step.key === 'sample-media'), true)
    assert.equal(steps.some((step) => step.key === 'sample-review'), true)
    assert.equal(steps.some((step) => step.key === 'mold-media'), type === '大货')
  }
})

test('returned direct labor exposes supplier confirmation without invented CAD approval', () => {
  const steps = productionWorkflowSteps('待确认供应商', '样品', { workflowEntry: 'labor' })
  assert.equal(steps[0].key, 'supplier')
  assert.equal(steps[0].state, 'current')
  assert.equal(productionNeedsCadConfirmation({ needsCadConfirmation: true, workflowEntry: 'labor' }), false)
  assert.equal(productionNeedsCadConfirmation({ needsCadConfirmation: true }), true)
})
