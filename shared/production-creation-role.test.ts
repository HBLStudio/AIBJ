import assert from 'node:assert/strict'
import test from 'node:test'
import { productionCreationRoles, resolveProductionCreationRole } from './production-creation-role.js'

test('multi-role creators explicitly choose the workflow identity', () => {
  assert.deepEqual(productionCreationRoles(['sales', 'quoter', 'design_dev']), ['sales', 'design_dev', 'quoter'])
  assert.equal(resolveProductionCreationRole(['sales', 'quoter'], 'sales'), 'sales')
  assert.equal(resolveProductionCreationRole(['sales', 'quoter'], 'quoter'), 'quoter')
  assert.equal(resolveProductionCreationRole(['sales', 'quoter'], undefined), null)
})
test('single-role compatibility and identity authorization', () => {
  assert.equal(resolveProductionCreationRole(['quoter'], undefined), 'quoter')
  assert.equal(resolveProductionCreationRole(['sales'], 'quoter'), null)
  assert.equal(resolveProductionCreationRole(['order_follower'], 'sales'), null)
  assert.equal(resolveProductionCreationRole(['super_admin'], 'design_dev'), 'design_dev')
  assert.deepEqual(productionCreationRoles(['sales']), ['sales'])
})
