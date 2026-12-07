import assert from 'node:assert/strict'
import test from 'node:test'
import { testRecordListSql } from './test-record-scope.js'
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
  assert.match(conditions.join(' AND '), /salesperson_union_id = \$1 OR/)
  assert.match(conditions.join(' AND '), /handler_union_id/)
  assert.match(conditions.join(' AND '), /<> '待指派跟单员'/)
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
  assert.deepEqual(conditions, [testRecordListSql('po')])
  assert.deepEqual(values, [])
})

test('design developers and quoters have owner scope, never all records', async () => {
  for (const role of ['design_dev', 'quoter']) {
    const pool = { query: async () => ({ rows: [{ code: role }] }) } as never
    const roles = await getProductionWorkspaceRoles(pool, { userId: 'user', grayEnabled: false })
    assert.equal(hasProductionWorkspaceAccess(roles), true)
    assert.equal(canCreateProductionOrder(roles), true)
    const conditions: string[] = []
    const values: Array<string | number | string[]> = []
    applyProductionVisibility(conditions, values, roles, 'on_me')
    assert.match(conditions.join(' AND '), /salesperson_union_id = \$1/)
    assert.deepEqual(values, ['on_me'])
  }
})

test('visibility keeps sales to own records and followers to assigned records', () => {
  const sales: Array<string | number | string[]> = []
  const salesConditions: string[] = []
  applyProductionVisibility(salesConditions, sales, ['sales'], 'on_sales')
  assert.deepEqual(sales, ['on_sales'])
  assert.match(salesConditions.join(' AND ') ?? '', /salesperson_union_id/)
  assert.doesNotMatch(salesConditions.join(' AND ') ?? '', /handler_union_id/)

  const follower: Array<string | number | string[]> = []
  const followerConditions: string[] = []
  applyProductionVisibility(followerConditions, follower, ['order_follower'], 'on_follow')
  assert.deepEqual(follower, ['on_follow'])
  assert.match(followerConditions.join(' AND ') ?? '', /handler_union_id/)
  assert.match(followerConditions.join(' AND ') ?? '', /handler_union_id/)
  assert.match(followerConditions.join(' AND ') ?? '', /<> '待指派跟单员' OR po.salesperson_union_id = \$1/)

  const both: Array<string | number | string[]> = []
  const bothConditions: string[] = []
  applyProductionVisibility(bothConditions, both, ['sales', 'order_follower'], 'on_me')
  assert.match(bothConditions.join(' AND ') ?? '', /OR/)

  const admin: Array<string | number | string[]> = []
  const adminConditions: string[] = []
  applyProductionVisibility(adminConditions, admin, ['super_admin'], 'on_admin')
  assert.deepEqual(adminConditions, [testRecordListSql('po')])
  assert.equal(admin.length, 0)
})

test('follower visibility requires the assignment step to have been submitted', () => {
  for (const roles of [['order_follower'], ['sales', 'order_follower']]) {
    const conditions: string[] = []
    const values: Array<string | number | string[]> = ['existing-filter']
    applyProductionVisibility(conditions, values, roles, 'on_follow')
    assert.match(conditions.join(' AND '), /handler_union_id/)
    assert.match(conditions.join(' AND '), /workflow_status/)
    assert.match(conditions.join(' AND '), /<> '待指派跟单员'/)
    assert.deepEqual(values, ['existing-filter', 'on_follow'])
    if (roles.includes('sales')) {
      assert.match(conditions.join(' AND '), /salesperson_union_id = \$2 OR \(/)
    }
  }
})

test('close reviewers can see pending and closed orders without an unused union parameter', () => {
  const conditions: string[] = []
  const values: Array<string | number | string[]> = []
  applyProductionVisibility(conditions, values, ['production_closer'], 'on_closer')
  assert.deepEqual(values, [])
  assert.match(conditions.join(' AND '), /close_status.*待审核/)
  assert.match(conditions.join(' AND '), /workflow_status.*已结单/)
  assert.doesNotMatch(conditions.join(' AND '), /\$1/)
})

test('draft selections do not become follower capabilities before submission', () => {
  for (const status of ['待指派跟单员', '  待指派跟单员  ']) {
    assert.equal(productionAssignmentSubmitted(status), false)
  }
  for (const status of ['待提交CAD', '待确认CAD', '待确认供应商', '工费确认中', '待合同下单', '待提交样品图', '已完成', null, '']) {
    assert.equal(productionAssignmentSubmitted(status), true)
  }
})
