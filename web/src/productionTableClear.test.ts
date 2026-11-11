import assert from 'node:assert/strict'
import test from 'node:test'
import { planProductionCellClear } from './productionTableClear'
import type { ProductionCellRange } from './productionCellSelection'
import type { ProductionTableAccess } from './productionTableEditing'
import type { ProductionListRecord } from './productionWorkspaceTypes'

const access: ProductionTableAccess = { unionId: 'sales', roleCodes: ['sales'], permissions: { createManual: false, editSalesFields: true, editFollowerFields: false, actions: ['confirm_order'] } }
const record = (id: string) => ({ id, businessId: id, businessSku: '123456', mabangOrder: 'order', productionRequirements: 'note', expectedQuantity: '0', orderQuantity: '25', orderType: '大货', status: '待指派跟单员', salesperson: { unionId: 'sales' }, handler: { unionId: 'follower' }, voided: false, complete: false } as ProductionListRecord)
const range = (row: string, field: string, endRow = row, endField = field): ProductionCellRange => ({ anchor: { row, field }, focus: { row: endRow, field: endField } })

test('clear plans a reversed rectangle without deleting records or writing values', () => {
  const records = [record('one'), record('two')]
  const before = JSON.stringify(records)
  const plan = planProductionCellClear(range('two', 'productionRequirements', 'one', 'mabangOrder'), records, ['mabangOrder', 'productionRequirements'], access)!
  assert.equal(plan.targets.length, 4)
  assert.ok(plan.targets.every((target) => target.value === ''))
  assert.deepEqual(plan.issues, [])
  assert.equal(JSON.stringify(records), before)
})

test('clear skips required quantity and readonly workflow fields at their original locations', () => {
  const plan = planProductionCellClear(range('one', 'mabangOrder', 'one', 'status'), [record('one')], ['mabangOrder', 'orderQuantity', 'status'], access)!
  assert.deepEqual(plan.targets.map((target) => target.field), ['mabangOrder'])
  assert.equal(plan.issues.length, 2)
  assert.match(plan.issues[0]!.reason, /下单数量不能为空/)
  assert.equal(plan.issues[1]!.row, 1)
  assert.equal(plan.issues[1]!.recordLabel, 'one')
})

test('numeric zero is a value that can be cleared rather than treated as empty', () => {
  const plan = planProductionCellClear(range('one', 'expectedQuantity'), [record('one')], ['expectedQuantity'], access)!
  assert.equal(plan.targets.length, 1)
  assert.equal(plan.targets[0]!.value, '')
  assert.equal(plan.unchanged, 0)
})

test('clear reads current draft values and avoids recording another empty operation', () => {
  const plan = planProductionCellClear(range('one', 'mabangOrder'), [record('one')], ['mabangOrder'], access, () => '')!
  assert.equal(plan.targets.length, 0)
  assert.equal(plan.unchanged, 1)
})

test('Mabang clear allows completed records but never bypasses ownership or missing permissions', () => {
  const rows = [record('one'), { ...record('two'), salesperson: { unionId: 'other', name: 'other' } }, { ...record('three'), complete: true }]
  const plan = planProductionCellClear(range('one', 'mabangOrder', 'three'), rows, ['mabangOrder'], access)!
  assert.equal(plan.targets.length, 2)
  assert.equal(plan.issues.length, 1)
  const locked = planProductionCellClear(range('one', 'productionRequirements', 'three'), rows, ['productionRequirements'], access)!
  assert.equal(locked.targets.length, 1)
  assert.equal(locked.issues.length, 2)
  assert.equal(planProductionCellClear(range('one', 'mabangOrder'), rows, ['mabangOrder'], { ...access, permissions: undefined })!.targets.length, 0)
})

test('select fields retain existing nonempty option validation', () => {
  const plan = planProductionCellClear(range('one', 'orderType'), [record('one')], ['orderType'], access)!
  assert.equal(plan.targets.length, 0)
  assert.match(plan.issues[0]!.reason, /须选择有效选项/)
})

test('attachments are explicitly reported instead of falsely claiming that they were cleared', () => {
  const plan = planProductionCellClear(range('one', 'image'), [record('one')], ['image'], access)!
  assert.equal(plan.targets.length, 0)
  assert.match(plan.issues[0]!.reason, /附件管理/)
})

test('stale or missing selection cannot clear another row or hidden field', () => {
  for (const selection of [null, range('missing', 'mabangOrder'), range('one', 'hidden'), range('one', 'mabangOrder', 'missing')]) {
    assert.equal(planProductionCellClear(selection, [record('one')], ['mabangOrder'], access), null)
  }
})
