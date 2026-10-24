import assert from 'node:assert/strict'
import test from 'node:test'
import { hasProductionOwnerRole, productionLaborEntryRole } from './production-entry.js'

test('design developers and quoters share normal production ownership actions', () => {
  for (const role of ['sales', 'super_admin', 'design_dev', 'quoter']) assert.equal(hasProductionOwnerRole([role]), true)
  for (const role of ['order_follower', 'purchaser', 'boss', 'labor_fee_reader']) assert.equal(hasProductionOwnerRole([role]), false)
})

test('only the effective design developer or quoter identity starts in labor', () => {
  assert.equal(productionLaborEntryRole(['sales']), null)
  assert.equal(productionLaborEntryRole(['super_admin']), null)
  assert.equal(productionLaborEntryRole(['quoter']), 'quoter')
  assert.equal(productionLaborEntryRole(['sales', 'quoter']), 'quoter')
  assert.equal(productionLaborEntryRole(['quoter', 'design_dev']), 'design_dev')
})
