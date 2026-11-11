import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyProductionVisibility,
  canWriteProductionData,
  canCreateProductionOrder,
  canFollowProductionOrder,
  getProductionWorkspaceRoles,
  hasProductionWorkspaceAccess,
  productionAssignmentSubmitted,
} from './production-order-access.js'

test('design developers follow assigned orders while quoters retain owner-only scope', () => {
  assert.equal(canFollowProductionOrder(['design_dev']), true)
  assert.equal(canFollowProductionOrder(['quoter']), false)
  const conditions: string[] = []
  const values: Array<string | number | string[]> = []
  applyProductionVisibility(conditions, values, ['design_dev'], 'on_design')
  assert.match(conditions[0], /salesperson_union_id = \$1 OR/)
  assert.match(conditions[0], /handler_union_id/)
  assert.match(conditions[0], /<> '待指派跟单员'/)
})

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
  assert.match(followerConditions[0] ?? '', /handler_union_id/)
  assert.match(followerConditions[0] ?? '', /<> '待指派跟单员' OR po.salesperson_union_id = \$1/)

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

test('follower visibility requires the assignment step to have been submitted', () => {
  for (const roles of [['order_follower'], ['sales', 'order_follower']]) {
    const conditions: string[] = []
    const values: Array<string | number | string[]> = ['existing-filter']
    applyProductionVisibility(conditions, values, roles, 'on_follow')
    assert.match(conditions[0], /handler_union_id/)
    assert.match(conditions[0], /workflow_status/)
    assert.match(conditions[0], /<> '待指派跟单员'/)
    assert.deepEqual(values, ['existing-filter', 'on_follow'])
    if (roles.includes('sales')) {
      assert.match(conditions[0], /salesperson_union_id = \$2 OR \(/)
    }
  }
})

test('draft selections do not become follower capabilities before submission', () => {
  for (const status of ['待指派跟单员', '  待指派跟单员  ']) {
    assert.equal(productionAssignmentSubmitted(status), false)
  }
  for (const status of ['待提交CAD', '待确认CAD', '待确认供应商', '工费确认中', '待合同下单', '待提交样品图', '已完成', null, '']) {
    assert.equal(productionAssignmentSubmitted(status), true)
  }
})
