import assert from 'node:assert/strict'
import test from 'node:test'
import { fillGridDown, gridColumnId, newGridRow, pasteGridCells } from './productionOrderGridModel'
import { pasteProductionGridClipboard } from './productionGridClipboard'
import { importedLaborRows, laborEntryColumns, laborEntryRequiredFields, laborOrdersFromRows } from './laborEntryGridModel'

test('labor columns include only the legacy role fields and their attachment groups', () => {
  assert.deepEqual(laborEntryColumns('design_dev').map(gridColumnId), ['sku', 'orderType', 'style', 'productionRequirements', 'supplier', 'orderQuantity', 'supplierUnitPrice', 'gramWeight', 'supplierNote', 'productImages', 'packagingImages'])
  assert.deepEqual(laborEntryColumns('quoter').map(gridColumnId), ['sku', 'style', 'productionRequirements', 'supplier', 'orderQuantity', 'confirmedLaborFee', 'castingWeight', 'remark', 'productImages', 'cadImages'])
})

test('design labor requires an explicit type and preserves it through paste, fill and import', async () => {
  assert.ok(laborEntryRequiredFields.has('orderType'))
  assert.deepEqual(newGridRow().orderType, [])
  const columns = laborEntryColumns('design_dev')
  const rows = pasteGridCells([newGridRow(), newGridRow()], 0, 0, [['SKU', '订单类型'], ['TYPE-1', '大货']], 'design_dev', [], [], columns)
  const filled = fillGridDown(rows, 0, 1, 1, 'design_dev', [], columns)
  assert.deepEqual(filled[1].orderType, ['大货'])
  const orders = laborOrdersFromRows(filled, 'design_dev')
  assert.equal(orders[0].orderType, '大货')
  assert.deepEqual((await importedLaborRows(orders))[0].orderType, ['大货'])
})

test('reordered local labor paste and fill use the visible fields and keep zero fees', () => {
  const columns = laborEntryColumns('quoter', ['confirmedLaborFee', 'sku'])
  const rows = pasteGridCells([newGridRow(), newGridRow()], 0, 0, [['0', 'LOCAL-SKU']], 'quoter', [], [], columns)
  assert.equal(rows[0].confirmedLaborFee, '0')
  assert.equal(rows[0].sku, 'LOCAL-SKU')
  const filled = fillGridDown(rows, 0, 1, 0, 'quoter', [], columns)
  assert.equal(filled[1].confirmedLaborFee, '0')
  assert.equal(filled[1].sku, '')
  assert.throws(() => pasteGridCells(rows, 0, 0, [['订单类型', 'SKU'], ['样品', 'A']], 'quoter', [], [], columns), /不支持的字段/)
})

test('labor clipboard keeps images in reordered product and packaging columns', () => {
  const image = new File(['image'], 'product.png', { type: 'image/png' })
  const columns = laborEntryColumns('design_dev', ['productImages', 'sku', 'packagingImages'])
  const rows = pasteProductionGridClipboard([newGridRow()], 0, 0, [['', 'LOCAL-SKU', '']], [[[image], [], [image]]], [image], 'design_dev', [], [], columns)
  assert.equal(rows[0].sku, 'LOCAL-SKU')
  assert.deepEqual(rows[0].attachments?.map((item) => item.slot), ['productImages', 'packagingImages'])
})

for (const origin of ['design_dev', 'quoter'] as const) test(`${origin} round trips imported values and attachments to the local creation payload`, async () => {
  const row = newGridRow()
  row.sku = 'LOCAL-SKU'; row.supplierUnitPrice = '0'; row.confirmedLaborFee = '0'
  row.supplierNote = '给供应商'; row.remark = '业务备注'; row.gramWeight = '2.3'; row.castingWeight = '4.5'
  row.attachments = [{ slot: 'productImages', file: new File(['image'], 'product.png', { type: 'image/png' }) }]
  const orders = laborOrdersFromRows([row], origin)
  assert.equal(orders[0].unitPrice, '0')
  assert.equal(orders[0].remark, origin === 'design_dev' ? '给供应商' : '业务备注')
  const imported = await importedLaborRows(orders)
  assert.equal(imported[0].sku, 'LOCAL-SKU')
  assert.equal(imported[0].attachments?.[0]?.file, row.attachments[0].file)
  const retry = laborOrdersFromRows([row], origin)
  assert.equal(JSON.stringify(retry), JSON.stringify(orders))
})
