import assert from 'node:assert/strict'
import test from 'node:test'
import ExcelJS from 'exceljs'
import {
  createPurchaseWorkbook,
  purchaseTemplateKindForRecord,
  resolvePurchaseTemplatePath,
  type PurchaseExportRecord,
} from './purchase-export-workbook.js'

function record(overrides: Partial<PurchaseExportRecord> = {}): PurchaseExportRecord {
  return {
    material: 'S925',
    supplier: '易发配件',
    followerSku: 'FOLLOW-SKU',
    followerRequirements: '跟单生产要求',
    quantity: 3,
    silverPrice: 16,
    laborFee: 12,
    handler: '跟单员',
    quoteNotes: '备注',
    cadImages: [],
    goldWeight: '',
    totalGoldWeight: '',
    fineness: '',
    goldPrice: '',
    chainLossToGold: '',
    supplementFee: '',
    singleTotalPrice: '',
    ...overrides,
  }
}

test('K 金 uses the gold sheet and all other materials use the accessory sheet', () => {
  assert.equal(purchaseTemplateKindForRecord(record({ material: '18K', supplier: '易发配件' })), '易发配件')
  assert.equal(purchaseTemplateKindForRecord(record({ material: '18K', supplier: '易发配件（含包装）' })), '易发配件')
  assert.equal(purchaseTemplateKindForRecord(record({ material: '18K', supplier: '其他供应商' })), '金货')
  assert.equal(purchaseTemplateKindForRecord(record({ material: 'S925', supplier: '其他供应商' })), '易发配件')
})

test('purchase workbook keeps only used sheets and fills the yellow input columns', async () => {
  const result = await createPurchaseWorkbook([
    record(),
    record({
      material: '18K',
      supplier: '其他供应商',
      followerSku: 'GOLD-SKU',
      followerRequirements: '金货要求',
      quantity: 2,
      silverPrice: '',
      goldWeight: 1.5,
      totalGoldWeight: 3,
      fineness: '18K',
      goldPrice: 800,
      chainLossToGold: 0.83805,
      supplementFee: 3.2,
      singleTotalPrice: 1234,
    }),
  ], { templatePath: resolvePurchaseTemplatePath(), loadImage: async () => null, exportedAt: new Date('2026-10-19T00:00:00.000Z') })
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  assert.deepEqual(workbook.worksheets.map((sheet) => sheet.name), ['易发配件', '金货'])
  const accessory = workbook.getWorksheet('易发配件')!
  assert.equal(accessory.getCell('D4').value, 'FOLLOW-SKU')
  assert.equal(accessory.getCell('E4').value, '跟单生产要求')
  assert.equal(accessory.getCell('G4').value, 3)
  assert.equal(accessory.getCell('J4').value, '备注')
  assert.equal(accessory.getCell('K4').value, null)
  assert.equal(accessory.getCell('C4').fill?.fgColor?.argb, 'FFFFFF00')
  const gold = workbook.getWorksheet('金货')!
  assert.equal(gold.getCell('D3').value, 'GOLD-SKU')
  assert.equal(gold.getCell('E3').value, '金货要求')
  assert.equal(gold.getCell('F3').value, 2)
  assert.equal(gold.getCell('H3').value, 3)
  assert.equal(gold.getCell('N3').value, 1234)
  assert.equal(gold.getCell('O3').value, null)
  assert.equal(gold.getCell('C3').fill?.fgColor?.argb, 'FFFFFF00')
  assert.match(result.fileName, /^供应商合同_\d{14}\.xlsx$/)
})

test('purchase workbook exports non-standard suppliers and materials', async () => {
  const result = await createPurchaseWorkbook(
    [record({ supplier: '其他供应商', material: 'S925' })],
    { loadImage: async () => null },
  )
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  assert.deepEqual(workbook.worksheets.map((sheet) => sheet.name), ['易发配件'])
})
