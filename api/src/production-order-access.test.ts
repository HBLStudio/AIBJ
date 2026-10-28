import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyProductionVisibility,
  canWriteProductionData,
  canCreateProductionOrder,
  getProductionWorkspaceRoles,
  hasProductionWorkspaceAccess,
} from './production-order-access.js'

test('followers can enter the production workspace but cannot create orders', () => {
  assert.equal(hasProductionWorkspaceAccess(['order_follower']), true)
  assert.equal(canCreateProductionOrder(['order_follower']), false)
  assert.equal(canCreateProductionOrder(['sales']), true)
  assert.equal(canCreateProductionOrder(['super_admin']), true)
  assert.equal(canCreateProductionOrder(['sales', 'order_follower']), true)
})

test('production reader sees all records and cannot write production data', () => {
  assert.equal(hasProductionWorkspaceAccess(['production_reader']), true)
  assert.equal(canCreateProductionOrder(['production_reader']), false)
  assert.equal(canWriteProductionData(['production_reader']), false)
  const conditions: string[] = []
  const values: Array<string | number | string[]> = []
  applyProductionVisibility(conditions, values, ['production_reader'], 'on_reader')
  assert.deepEqual(conditions, [])
  assert.deepEqual(values, [])
})

test('gray design developers and quoters have owner scope, never all records', async () => {
  for (const role of ['design_dev', 'quoter']) {
    const pool = { query: async () => ({ rows: [{ code: role }] }) } as never
    assert.equal((await getProductionWorkspaceRoles(pool, { userId: 'user', grayEnabled: false })).size, 0)
    const roles = await getProductionWorkspaceRoles(pool, { userId: 'user', grayEnabled: true })
    assert.equal(hasProductionWorkspaceAccess(roles), true)
    assert.equal(canCreateProductionOrder(roles), true)
    const conditions: string[] = []
    const values: Array<string | number | string[]> = []
    applyProductionVisibility(conditions, values, roles, 'on_me')
    assert.match(conditions[0], /salesperson_union_id = \$1/)
    assert.deepEqual(values, ['on_me'])
  }
})

test('visibility keeps sales to own records and followers to assigned records', () => {
  const sales: Array<string | number | string[]> = []
  const salesConditions: string[] = []
  applyProductionVisibility(salesConditions, sales, ['sales'], 'on_sales')
  assert.deepEqual(sales, ['on_sales'])
  assert.match(salesConditions[0] ?? '', /salesperson_union_id/)
  assert.doesNotMatch(salesConditions[0] ?? '', /handler_union_id/)

  const follower: Array<string | number | string[]> = []
  const followerConditions: string[] = []
  applyProductionVisibility(followerConditions, follower, ['order_follower'], 'on_follow')
  assert.deepEqual(follower, ['on_follow'])
  assert.match(followerConditions[0] ?? '', /handler_union_id/)
  assert.doesNotMatch(followerConditions[0] ?? '', /salesperson_union_id/)

  const both: Array<string | number | string[]> = []
  const bothConditions: string[] = []
  applyProductionVisibility(bothConditions, both, ['sales', 'order_follower'], 'on_me')
  assert.match(bothConditions[0] ?? '', /OR/)

  const admin: Array<string | number | string[]> = []
  const adminConditions: string[] = []
  applyProductionVisibility(adminConditions, admin, ['super_admin'], 'on_admin')
  assert.equal(adminConditions.length, 0)
  assert.equal(admin.length, 0)
})
