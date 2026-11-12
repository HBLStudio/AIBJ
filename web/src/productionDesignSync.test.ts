import assert from 'node:assert/strict'
import test from 'node:test'
import { productionCellEditor, type ProductionTableAccess } from './productionTableEditing'
import { productionTableUploadSlot } from './productionTableFieldPolicy'
import { planProductionCellPaste } from './productionTableClipboard'
import { planProductionTableFill } from './productionTableFill'
import type { ProductionListRecord } from './productionWorkspaceTypes'

const record = { id: 'one', designSourceSync: true, status: '待确认供应商', orderType: '大货',
  businessSku: '业务', followerSku: '业务', productionRequirements: '要求', followerRequirements: '要求',
  salesperson: { unionId: 'person' }, handler: { unionId: 'person' }, voided: false, complete: false } as ProductionListRecord
const access: ProductionTableAccess = { unionId: 'person', roleCodes: ['design_dev'], permissions: {
  createManual: true, editSalesFields: true, editFollowerFields: true, actions: ['confirm_supplier', 'confirm_order'],
} }
const range = (field: string) => ({ anchor: { row: 'one', field }, focus: { row: 'one', field } })

test('synchronized targets reject editors, paste, clear and fill while sources stay writable', () => {
  for (const state of [{}, { status: '工费确认中' }, { status: '入库发货', complete: true }, { status: '已作废', voided: true }]) {
    const row = { ...record, ...state }
    for (const field of ['followerSku', 'followerRequirements', 'finalConfirmationImages']) {
      assert.equal(productionCellEditor(field, row, access), null)
      assert.equal(productionTableUploadSlot(field, row, access), null)
      for (const text of ['强行覆盖', '']) {
        const plan = planProductionCellPaste(range(field), [row], [field], text, access)!
        assert.equal(plan.targets.length, 0)
        assert.equal(plan.imageTargets.length, 0)
      }
      assert.throws(() => planProductionTableFill([row, { ...row, id: 'two' }], field, 'one', 'two', '强行覆盖', access), /不可编辑/)
    }
    assert.ok(productionCellEditor('businessSku', row, access))
    assert.ok(productionCellEditor('productionRequirements', row, access))
    assert.equal(productionTableUploadSlot('cadImages', row, access), 'cadImages')
  }
  const imagePaste = planProductionCellPaste(range('finalConfirmationImages'), [record], ['finalConfirmationImages'], {
    cells: [['']], images: [{ row: 0, column: 0, files: [new File(['image'], 'CAD.png', { type: 'image/png' })] }],
  }, access)!
  assert.equal(imagePaste.imageTargets.length, 0)
  assert.equal(imagePaste.skipped, 1)
})

test('mixed paste and fill preserve synced targets without blocking ordinary orders', () => {
  const ordinary = { ...record, id: 'two', designSourceSync: false }
  const plan = planProductionCellPaste({ anchor: { row: 'one', field: 'followerSku' }, focus: { row: 'two', field: 'followerSku' } },
    [record, ordinary], ['followerSku'], '独立维护', access)!
  assert.deepEqual(plan.targets.map(target => target.record.id), ['two'])
  const fill = planProductionTableFill([ordinary, record], 'followerSku', 'two', 'one', '填充', access)
  assert.equal(fill.skipped, 1)
  assert.equal(fill.targets.length, 0)
  assert.ok(productionCellEditor('followerRequirements', ordinary, access))
  assert.equal(productionTableUploadSlot('finalConfirmationImages', ordinary, access), 'finalConfirmationImages')
})

test('existing designer CAD images stay readonly without silently locking unsynchronized historical text', () => {
  const historical = { ...record, designSourceSync: false, finalConfirmationFromCad: true }
  assert.equal(productionTableUploadSlot('finalConfirmationImages', historical, access), null)
  assert.equal(productionCellEditor('finalConfirmationImages', historical, access), null)
  assert.ok(productionCellEditor('followerSku', historical, access))
})
