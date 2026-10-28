import assert from 'node:assert/strict'
import test from 'node:test'
import { planProductionTableFill } from './productionTableFill'
import type { ProductionTableAccess } from './productionTableEditing'
import type { ProductionListRecord } from './productionWorkspaceTypes'

const access: ProductionTableAccess = { unionId: 'sales', roleCodes: ['sales'], permissions: { createManual: false, editSalesFields: true, editFollowerFields: false, actions: ['confirm_order'] } }
const row = (id: string, extra: Partial<ProductionListRecord> = {}) => ({ id, status: '待指派跟单员', orderType: '大货', sku: id, businessSku: id, salesperson: { unionId: 'sales', name: '业务' }, handler: null, urgency: '正常交期', orderQuantity: '25', needsMold: true, voided: false, complete: false, ...extra }) as ProductionListRecord

test('fill follows visible row order and only includes rows below source through target', () => {
  const records = [row('before'), row('source'), row('second'), row('third'), row('after')]
  const plan = planProductionTableFill(records, 'sku', 'source', 'third', 'source', access)
  assert.deepEqual(plan.targets.map(({ record }) => record.id), ['second', 'third'])
  assert.equal(plan.targets.every(({ editor, value }) => editor.key === 'sku' && value === 'source'), true)
})

test('fill counts locked and unchanged rows without inventing values or overriding permissions', () => {
  const records = [row('source', { urgency: '紧急' }), row('changed'), row('same', { urgency: '紧急' }), row('locked', { status: '待提交CAD' }), row('other', { salesperson: { unionId: 'other', name: '其他' } })]
  const plan = planProductionTableFill(records, 'urgency', 'source', 'other', '紧急', access)
  assert.deepEqual(plan.targets.map(({ record }) => record.id), ['changed'])
  assert.equal(plan.unchanged, 1)
  assert.equal(plan.skipped, 2)
})

test('fill preserves zero, false and blank optional text, without incrementing numeric sequences', () => {
  const records = [row('source'), row('target')]
  for (const [field, value] of [['orderQuantity', '0'], ['needsMold', '否'], ['remark', '']] as const) {
    const next = field === 'remark' ? records.map((record) => ({ ...record, remark: '待清除' })) : records
    const plan = planProductionTableFill(next, field, 'source', 'target', value, access)
    assert.equal(plan.targets[0]?.value, value)
  }
})

test('generic SKU fill skips different responsibility fields even for an administrator', () => {
  const admin: ProductionTableAccess = { ...access, roleCodes: ['super_admin'], permissions: { ...access.permissions!, editFollowerFields: true } }
  const plan = planProductionTableFill([row('source'), row('follower', { followerSku: 'FOLLOW' })], 'sku', 'source', 'follower', 'BUSINESS', admin)
  assert.equal(plan.skipped, 1)
  assert.equal(plan.targets.length, 0)
})

test('invalid sources and values never produce writable targets', () => {
  const records = [row('source'), row('target')]
  for (const [field, value] of [['orderQuantity', ''], ['orderQuantity', '-1'], ['urgency', '未知'], ['status', '已完成']] as const) assert.throws(() => planProductionTableFill(records, field, 'source', 'target', value, access))
  assert.deepEqual(planProductionTableFill(records, 'sku', 'target', 'source', 'text', access).targets, [])
  assert.deepEqual(planProductionTableFill(records, 'sku', 'source', 'missing', 'text', access).targets, [])
  assert.deepEqual(planProductionTableFill(records, 'sku', 'source', 'source', 'text', access).targets, [])
})
