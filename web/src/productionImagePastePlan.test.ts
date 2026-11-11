import assert from 'node:assert/strict'
import test from 'node:test'
import { planProductionCellPaste } from './productionTableClipboard'
import type { ProductionListRecord } from './productionWorkspaceTypes'
import type { ProductionTableAccess } from './productionTableEditing'

const rows = ['one', 'two', 'three'].map((id) => ({ id, status: '待指派跟单员', salesperson: { unionId: 'sales', name: '业务员' }, productImages: [], complete: false, voided: false }) as unknown as ProductionListRecord)
const access = { unionId: 'sales', roleCodes: ['sales'], permissions: { editSalesFields: true, editFollowerFields: false } } as ProductionTableAccess
const file = new File(['a'], '甲.png', { type: 'image/png' })
const range = { anchor: { row: 'one', field: 'image' }, focus: { row: 'two', field: 'image' } }
test('positioned images produce per-row replace targets instead of skipped image cells', () => {
  const plan = planProductionCellPaste(range, rows, ['image'], { cells: [[''], ['']], images: [{ row: 0, column: 0, files: [file] }, { row: 1, column: 0, files: [file] }], imageMode: 'append' }, access)!
  assert.equal(plan.imageTargets.length, 2)
  assert.deepEqual(plan.imageTargets.map((target) => [target.record.id, target.mode]), [['one', 'replace'], ['two', 'replace']])
  assert.equal(plan.skipped, 0)
})
test('one source image never fills a selected multi-row rectangle and never appends', () => {
  const plan = planProductionCellPaste(range, rows, ['image'], { cells: [['']], images: [{ row: 0, column: 0, files: [file] }], imageMode: 'append' }, access)!
  assert.equal(plan.imageTargets.length, 1)
  assert.equal(plan.imageTargets[0]!.mode, 'replace')
})
test('image permissions are checked per row without compacting skipped positions', () => {
  const changed = rows.map((row, index) => index === 0 ? { ...row, salesperson: { unionId: 'other', name: '其他业务员' } } : row)
  const plan = planProductionCellPaste(range, changed, ['image'], { cells: [[''], ['']], images: [{ row: 0, column: 0, files: [file] }, { row: 1, column: 0, files: [file] }] }, access)!
  assert.deepEqual(plan.imageTargets.map((target) => target.record.id), ['two'])
  assert.equal(plan.issues[0]!.targetRow, 1)
})
