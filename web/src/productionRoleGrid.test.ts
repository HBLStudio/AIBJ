import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import ExcelJS from 'exceljs'
import { makePng } from '../../shared/test-image-bytes'
import { creationGridColumns, creationGridAttachmentColumns, pasteGridCells, newGridRow, fillGridDown } from './productionOrderGridModel'
import { parseProductionOrderGridBuffer } from './productionOrderGridImport'

async function workbook(headers: string[], values: Record<string, string>, imageColumns: string[] = []) {
  const book = new ExcelJS.Workbook()
  const sheet = book.addWorksheet('生产单')
  sheet.addRow(headers)
  sheet.addRow(headers.map((name) => values[name] ?? ''))
  for (const label of imageColumns) {
    const id = book.addImage({ base64: 'data:image/png;base64,' + makePng(40, 40).toString('base64'), extension: 'png' })
    sheet.addImage(id, { tl: { col: headers.indexOf(label), row: 1 }, ext: { width: 40, height: 40 } })
  }
  return Uint8Array.from(new Uint8Array(await book.xlsx.writeBuffer())).buffer
}

test('role layouts expose only their fields and keep clipboard indexes correct', () => {
  assert.equal(creationGridColumns('design_dev').some(({ key }) => key === 'salePrice'), false)
  assert.equal(creationGridColumns('quoter').some(({ key }) => key === 'supplierUnitPrice'), false)
  assert.deepEqual(creationGridAttachmentColumns('design_dev').map(({ slot }) => slot), ['productImages', 'packagingImages'])
  const column = creationGridColumns('quoter').findIndex(({ key }) => key === 'confirmedLaborFee')
  const rows = pasteGridCells([newGridRow(), newGridRow()], 0, column, [['6.5']], 'quoter')
  assert.equal(rows[0].confirmedLaborFee, '6.5')
  assert.equal(fillGridDown(rows, 0, 1, column, 'quoter')[1].confirmedLaborFee, '6.5')
  assert.throws(() => pasteGridCells([newGridRow()], 0, 0, [['SKU', '单价'], ['ABC', '5']], 'quoter'), /其他建单身份/)
})
for (const role of ['design_dev', 'quoter'] as const) test(role + ' template, import and source amount stay aligned', async () => {
  const label = role === 'design_dev' ? '设计开发' : '报价员'
  const file = new ExcelJS.Workbook()
  await file.xlsx.load(Uint8Array.from(await readFile('web/public/生产单表格导入模板-' + label + '.xlsx')).buffer)
  const columns = [...creationGridColumns(role).map(({ label }) => label), ...creationGridAttachmentColumns(role).map(({ label }) => label)]
  assert.deepEqual(Array.from(file.worksheets[0].getRow(1).values as unknown[]).slice(1), columns)
  const values = { SKU: '0001', 订单类型: '大货', 需确认版种: '否', 需要确认版种: '否', 紧急程度: '正常交期', 下单数量: '2', 款式: '戒指', 材质: 'S925', 生产要求: '按图制作', 供应商参考价: '0', 单价: '0', 核定工费: '0', 确认工费: '0', 克重: '1.2', 倒模重量: '2.3', 供应商备注: '给供应商的说明', 业务备注: '普通备注', 备注: '普通备注' }
  const images = creationGridAttachmentColumns(role).map(({ label }) => label)
  const bytes = await workbook(columns, values, images)
  const [row] = await parseProductionOrderGridBuffer('role.xlsx', bytes, role)
  assert.equal(row.sku, '0001')
  assert.equal(row[role === 'design_dev' ? 'supplierUnitPrice' : 'confirmedLaborFee'], '0')
  assert.deepEqual(row.attachments?.map(({ slot }) => slot), creationGridAttachmentColumns(role).map(({ slot }) => slot))
  await assert.rejects(parseProductionOrderGridBuffer('role.xlsx', bytes, role === 'design_dev' ? 'quoter' : 'design_dev'), /身份不一致/)
})
test('old designer template retains all source fields without assigning missing business choices', async () => {
  const columns = ['序号', 'SKU', '图片', '款式', '生产要求', '供应商', '数量', '单价', '合计', '供应商备注', '包装', '克重']
  const bytes = await workbook(columns, { 序号: '1', SKU: 'DESIGN-01', 款式: '戒指', 生产要求: '按图制作', 供应商: '供应商A', 数量: '2', 单价: '0', 合计: '原表参考', 供应商备注: '包装要求', 克重: '1.2' }, ['图片', '包装'])
  const [row] = await parseProductionOrderGridBuffer('legacy-design.xlsx', bytes, 'design_dev')
  assert.equal(row.supplierUnitPrice, '0')
  assert.equal(row.supplierNote, '包装要求')
  assert.equal(row.remark, '')
  assert.equal(row.importedTotal, '原表参考')
  assert.deepEqual(row.orderType, [])
  assert.equal(row.material, '')
  assert.deepEqual(row.attachments?.map(({ slot }) => slot), ['productImages', 'packagingImages'])
})
test('old quoter template keeps CAD separate, casting units normalized and normal required data empty', async () => {
  const columns = ['序号', 'SKU', '生产要求', 'CAD图纸', '确认工费', '下单数量', '备注', '倒模重量', '供应商']
  const bytes = await workbook(columns, { 序号: '1', SKU: 'QUOTE-01', 生产要求: '戒指\n材质：925纯银', 确认工费: '6.5', 下单数量: '3', 备注: '普通备注', 倒模重量: '2.3g' }, ['CAD图纸'])
  const [row] = await parseProductionOrderGridBuffer('legacy-quoter.xlsx', bytes, 'quoter')
  assert.equal(row.confirmedLaborFee, '6.5')
  assert.equal(row.castingWeight, '2.3')
  assert.equal(row.supplierNote, '')
  assert.equal(row.remark, '普通备注')
  assert.deepEqual(row.attachments?.map(({ slot }) => slot), ['cadImages'])
})
