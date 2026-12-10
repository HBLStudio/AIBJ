import assert from 'node:assert/strict'
import test from 'node:test'
import ExcelJS from 'exceljs'
import { toPurchaseExportRecord } from './contract-export.js'
import type { LaborQueryRow } from './labor-workspace-access.js'
import { createPurchaseWorkbook, type PurchaseExportRecord } from './purchase-export-workbook.js'

function goldRecord(overrides: Partial<PurchaseExportRecord> = {}): PurchaseExportRecord {
  return {
    material: '18K', supplier: '测试供应商', followerSku: '金款甲', followerRequirements: '保持原文',
    quantity: 2, silverPrice: '', laborFee: 0, handler: '跟单甲', quoteNotes: '', cadImages: [],
    goldWeight: 1, totalGoldWeight: 2, fineness: '18K', goldPrice: 800,
    chainLossToGold: 0.83805, supplementFee: 0, singleTotalPrice: 100,
    ...overrides,
  }
}

async function workbookOf(records: PurchaseExportRecord[]) {
  const generated = await createPurchaseWorkbook(records, { loadImage: async () => null })
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(generated.buffer as never)
  return workbook.getWorksheet('金货')!
}

test('missing gold labor prices stay blank while explicit zero and three decimal places survive mapping', () => {
  const row = { fields: { 材质: '18K', 数量: '2' }, final_price: null } as unknown as LaborQueryRow
  assert.equal(toPurchaseExportRecord(row).laborFee, '')
  assert.equal(toPurchaseExportRecord({ ...row, final_price: '0' }).laborFee, 0)
  assert.equal(toPurchaseExportRecord({ ...row, final_price: '3.547' }).laborFee, 3.547)
  assert.equal(toPurchaseExportRecord({
    ...row, fields: { 材质: '18K', 数量: '2', 工费: '0' },
  }).laborFee, 0)
})

test('missing gold amounts do not produce a zero or partial complete total and name the affected item', async () => {
  const sheet = await workbookOf([
    goldRecord(),
    goldRecord({ followerSku: '金款乙', goldWeight: '', totalGoldWeight: '', goldPrice: '', laborFee: '', supplementFee: '', singleTotalPrice: '' }),
  ])
  const itemRows = new Map<string, number>()
  sheet.eachRow((row, number) => {
    if (typeof row.getCell(1).value === 'number') itemRows.set(row.getCell(4).text, number)
  })
  const pricedRow = itemRows.get('金款甲')
  const incompleteRow = itemRows.get('金款乙')
  assert.ok(pricedRow)
  assert.ok(incompleteRow)
  assert.equal(sheet.getCell(`O${pricedRow}`).value, 100)
  assert.ok(sheet.getCell(`O${incompleteRow}`).value === '' || sheet.getCell(`O${incompleteRow}`).value === null)
  assert.equal(sheet.getCell(`K${incompleteRow}`).value, '')
  assert.equal(sheet.getCell('O5').value, '待确认')
  assert.equal(sheet.getCell('H5').value, '待确认')
  const visible: string[] = []
  sheet.eachRow((row) => row.eachCell((cell) => { if (typeof cell.value === 'string') visible.push(cell.value) }))
  const text = visible.join('\n')
  assert.match(text, /单款总价未填写1款/)
  assert.match(text, /金款乙.*金重.*金价.*工费.*补口费.*单款总价/)
  assert.equal(sheet.getCell(`E${incompleteRow}`).value, '保持原文')
  assert.match(sheet.pageSetup.printArea ?? '', /[6-9]\d*$/)
})

test('explicit zero is complete and keeps numeric sum formulas without a missing-price warning', async () => {
  const sheet = await workbookOf([goldRecord({
    goldWeight: 0, totalGoldWeight: 0, goldPrice: 0, laborFee: 0, supplementFee: 0, singleTotalPrice: 0,
  })])
  assert.equal(sheet.getCell('K3').value, 0)
  assert.equal(sheet.getCell('O3').value, 0)
  assert.deepEqual(sheet.getCell('O4').value, { formula: 'SUM(O3:O3)' })
  const values: string[] = []
  sheet.eachRow((row) => row.eachCell((cell) => values.push(cell.text)))
  assert.doesNotMatch(values.join('\n'), /计价资料待确认/)
})

test('missing calculation detail is visible even when an explicit total exists', async () => {
  const sheet = await workbookOf([goldRecord({ laborFee: '' })])
  assert.deepEqual(sheet.getCell('O4').value, { formula: 'SUM(O3:O3)' })
  assert.equal(sheet.getCell('K3').value, '')
  const values: string[] = []
  sheet.eachRow((row) => row.eachCell((cell) => values.push(cell.text)))
  assert.match(values.join('\n'), /金款甲.*工费/)
})

test('missing gold loss conversion is named even when other pricing fields exist', async () => {
  const sheet = await workbookOf([goldRecord({ chainLossToGold: '' })])
  const values: string[] = []
  sheet.eachRow((row) => row.eachCell((cell) => values.push(cell.text)))
  assert.match(values.join('\n'), /金款甲.*连耗折足/)
})

test('long missing-item notes preserve full text using bounded physical row heights', async () => {
  const sku = '长款说明'.repeat(3000)
  const sheet = await workbookOf([goldRecord({ followerSku: sku, laborFee: '' })])
  const noteRows: number[] = []
  sheet.eachRow((row) => {
    const cell = row.getCell(1)
    if (!cell.isMerged || cell.master.row === row.number) {
      if (cell.text.includes(`SKU：${sku}`)) noteRows.push(row.number)
    }
    assert.ok((row.height ?? 15) <= 409.5)
  })
  assert.equal(noteRows.length, 1)
  assert.ok(sheet.getCell(noteRows[0]!, 1).text.includes(sku))
})

test('pricing notes remain readable in a bounded left-side region at normal font size', async () => {
  const sheet = await workbookOf([goldRecord({ laborFee: '', singleTotalPrice: '' })])
  const note = sheet.getCell('A5')
  assert.match(note.text, /计价资料待确认/)
  assert.equal(note.font.size, 11)
  let width = 0
  for (let column = 1; column <= sheet.columnCount; column++) {
    const cell = sheet.getCell(5, column)
    if (cell.master.address === note.address) width += sheet.getColumn(column).width ?? 8
  }
  assert.ok(width <= 100, `explanation width ${width} exceeds a normal screen reading area`)
  assert.equal(sheet.pageSetup.fitToHeight, 0)
})
