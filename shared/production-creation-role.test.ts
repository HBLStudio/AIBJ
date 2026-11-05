import assert from 'node:assert/strict'
import test from 'node:test'
import { productionCreationRoles, productionWorkspaceCreationRoles, resolveProductionCreationRole } from './production-creation-role.js'

test('multi-role creators explicitly choose the workflow identity', () => {
  assert.deepEqual(productionCreationRoles(['sales', 'quoter']), ['sales', 'quoter'])
  assert.equal(resolveProductionCreationRole(['sales', 'quoter'], 'sales'), 'sales')
  assert.equal(resolveProductionCreationRole(['sales', 'quoter'], 'quoter'), 'quoter')
  assert.equal(resolveProductionCreationRole(['sales', 'quoter'], undefined), null)
})
test('design developers are locked to design creation unless super admin', () => {
  for (const roles of [['design_dev'], ['sales', 'design_dev'], ['quoter', 'design_dev'], ['sales', 'quoter', 'design_dev']]) {
    assert.deepEqual(productionCreationRoles(roles), ['design_dev'])
    assert.equal(resolveProductionCreationRole(roles, undefined), 'design_dev')
    assert.equal(resolveProductionCreationRole(roles, 'design_dev'), 'design_dev')
    assert.equal(resolveProductionCreationRole(roles, 'sales'), null)
    assert.equal(resolveProductionCreationRole(roles, 'quoter'), null)
  }
  assert.deepEqual(productionCreationRoles(['super_admin', 'design_dev']), ['sales', 'design_dev', 'quoter'])
  for (const role of ['sales', 'design_dev', 'quoter']) assert.equal(resolveProductionCreationRole(['super_admin', 'design_dev'], role), role)
})
test('single-role compatibility and identity authorization', () => {
  assert.equal(resolveProductionCreationRole(['quoter'], undefined), 'quoter')
  assert.equal(resolveProductionCreationRole(['sales'], 'quoter'), null)
  assert.equal(resolveProductionCreationRole(['order_follower'], 'sales'), null)
  assert.equal(resolveProductionCreationRole(['super_admin'], 'design_dev'), 'design_dev')
  assert.deepEqual(productionCreationRoles(['sales']), ['sales'])
})

test('production workspace creation is reserved for sales; design and quoter use local labor entry', () => {
  assert.deepEqual(productionWorkspaceCreationRoles(['sales']), ['sales'])
  assert.deepEqual(productionWorkspaceCreationRoles(['super_admin']), ['sales'])
  assert.deepEqual(productionWorkspaceCreationRoles(['sales', 'quoter']), ['sales'])
  for (const roles of [['design_dev'], ['quoter'], ['sales', 'design_dev'], ['sales', 'design_dev', 'quoter']]) {
    assert.deepEqual(productionWorkspaceCreationRoles(roles), [])
  }
  assert.deepEqual(productionWorkspaceCreationRoles(['super_admin', 'sales', 'design_dev', 'quoter']), ['sales'])
})
