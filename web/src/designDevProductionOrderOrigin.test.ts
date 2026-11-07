import assert from 'node:assert/strict'
import test from 'node:test'
import { designDevProductionOrderOrigin } from './designDevProductionOrderOrigin'

test('design development role takes precedence over quoter role', () => {
  assert.equal(designDevProductionOrderOrigin(['quoter', 'design_dev'], ['design_dev', 'quoter']), 'design_dev')
})

test('quoter role is selected when design development role is absent, including super admins', () => {
  assert.equal(designDevProductionOrderOrigin(['super_admin', 'quoter'], ['design_dev', 'quoter']), 'quoter')
})

test('super admin without either business role defaults to the available design development origin', () => {
  assert.equal(designDevProductionOrderOrigin(['super_admin'], ['design_dev', 'quoter']), 'design_dev')
})

test('super admin with a quoter role defaults to design development when quoter creation is retired', () => {
  assert.equal(designDevProductionOrderOrigin(['super_admin', 'quoter'], ['design_dev']), 'design_dev')
})
