import assert from 'node:assert/strict'
import test from 'node:test'
import { shouldShowProductionDetailPerson } from './productionDetailPeople.js'

test('hides unassigned people only for local-only production orders', () => {
  assert.equal(shouldShowProductionDetailPerson('local_only', null), false)
  assert.equal(shouldShowProductionDetailPerson('local_only', undefined), false)
  assert.equal(shouldShowProductionDetailPerson('local_only', { unionId: 'on_sales', name: '业务员甲' }), true)
  assert.equal(shouldShowProductionDetailPerson('synced', null), true)
  assert.equal(shouldShowProductionDetailPerson('pending', null), true)
})
