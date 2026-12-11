import assert from 'node:assert/strict'
import test from 'node:test'
import { productionPayloadBoolean } from './production-payload-values.js'
import { productionNeedsLaborConfirmation } from './production-labor-choice.js'

test('production payload booleans accept saved JSON strings', () => {
  assert.equal(productionPayloadBoolean({ choice: true }, 'choice'), true)
  assert.equal(productionPayloadBoolean({ choice: false }, 'choice'), false)
  assert.equal(productionPayloadBoolean({ choice: 'true' }, 'choice'), true)
  assert.equal(productionPayloadBoolean({ choice: 'false' }, 'choice'), false)
  assert.equal(productionPayloadBoolean({}, 'choice'), undefined)
})

test('labor confirmation choice keeps legacy values aligned with the list', () => {
  assert.equal(productionNeedsLaborConfirmation({ skipLaborConfirmation: true }), false)
  assert.equal(productionNeedsLaborConfirmation({ skipLaborConfirmation: 'true' }), false)
  assert.equal(productionNeedsLaborConfirmation({ skipLaborConfirmation: false }), true)
  assert.equal(productionNeedsLaborConfirmation({ skipLaborConfirmation: 'false' }), true)
  assert.equal(productionNeedsLaborConfirmation({ laborFlow: '否' }), false)
  assert.equal(productionNeedsLaborConfirmation({ laborFlow: '直接合同下单' }), false)
  assert.equal(productionNeedsLaborConfirmation({}), true)
})
