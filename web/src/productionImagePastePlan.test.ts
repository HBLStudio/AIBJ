import assert from 'node:assert/strict'
import test from 'node:test'
import { planProductionCellPaste } from './productionTableClipboard'
import type { ProductionListRecord } from './productionWorkspaceTypes'
import type { ProductionTableAccess } from './productionTableEditing'
import { productionTableUploadSlot } from './productionTableFieldPolicy'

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

test('editable image cells with text-only or empty clipboard content are not reported as read-only', () => {
  const sameOwner = { ...rows[0]!, status: '待确认供应商', handler: { unionId: 'sales', name: '业务员' }, sameOwnerAccess: { editSalesFields: true, editFollowerFields: true, actions: [] } } as ProductionListRecord
  for (const field of ['image', 'customerLogos', 'cadImages', 'finalConfirmationImages']) {
    assert.ok(productionTableUploadSlot(field, sameOwner, access), field)
    const selected = { anchor: { row: sameOwner.id, field }, focus: { row: sameOwner.id, field } }
    for (const text of ['', '图片.png', 'C:\\图片\\CAD.png']) {
      const plan = planProductionCellPaste(selected, [sameOwner], [field], text, access)!
      assert.equal(plan.targets.length + plan.imageTargets.length, 0)
      assert.equal(plan.skipped, 1)
      assert.match(plan.issues[0]!.reason, /剪贴板.*没有.*图片/)
      assert.doesNotMatch(plan.issues[0]!.reason, /只读|角色|权限/)
    }
  }
})

test('protected image cells explain the actual source restriction with and without clipboard images', () => {
  const current = { ...rows[0]!, finalConfirmationFromCad: true } as ProductionListRecord
  const selected = { anchor: { row: current.id, field: 'finalConfirmationImages' }, focus: { row: current.id, field: 'finalConfirmationImages' } }
  for (const images of [[], [{ row: 0, column: 0, files: [file] }]]) {
    const plan = planProductionCellPaste(selected, [current], ['finalConfirmationImages'], { cells: [['']], images }, access)!
    assert.equal(plan.targets.length + plan.imageTargets.length, 0)
    assert.match(plan.issues[0]!.reason, /请在 CAD 图中维护/)
  }
})

test('a clipboard image read failure takes priority over the missing-image message', () => {
  const selected = { anchor: range.anchor, focus: range.anchor }
  const plan = planProductionCellPaste(selected, rows, ['image'], { cells: [['']], unsupported: [{ row: 0, column: 0, reason: '原图片已删除或不存在，保留原图' }] }, access)!
  assert.match(plan.issues[0]!.reason, /原图片已删除或不存在/)
})
