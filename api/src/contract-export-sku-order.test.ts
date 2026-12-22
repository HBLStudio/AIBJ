import assert from 'node:assert/strict'
import test from 'node:test'
import ExcelJS from 'exceljs'
import sharp from 'sharp'
import { createSupplierContractWorkbook, type ContractExportRecord } from './contract-export-workbook.js'
import { createPurchaseWorkbook, type PurchaseExportRecord } from './purchase-export-workbook.js'
import { createUnifiedSupplierContractWorkbook } from './unified-contract-export-workbook.js'

const skus = [
  'GSE100-14K-P', ' ', 'GSE10-14K-P-10', 'GSE2-14K-P', ' GSE10-14K-P-2 ',
  'gse2-14k-p', '0', '', 'GSE100-14K-B', 'GSR1-14K',
]
// Hand-checked natural order; equal normalized SKUs and blank SKUs stay stable.
const expectedIndices = [6, 3, 5, 4, 2, 8, 0, 9, 1, 7]
const exportedAt = new Date('2026-11-25T02:00:00.000Z')

function supplierRecords(supplier: string, material: string): ContractExportRecord[] {
  return skus.map((sku, index) => ({
    material, supplier, sku, productionRequirements: `要求${index + 1}`, quantity: index + 1,
    laborFee: index + 0.125, sampleFee: index + 0.5, versionFee: index + 0.25, orderType: '大货', handler: '跟单员', quoteNotes: '',
    cadImages: [{ fileToken: String(index), kind: 'cad' }], supplierRemarkImages: [],
    silverPrice: '', stoneWeight: '', singleSilverWeight: '', totalSilverWeight: '',
  }))
}

function purchaseRecords(supplier: string, material: string): PurchaseExportRecord[] {
  return skus.map((followerSku, index) => ({
    material, supplier, followerSku, followerRequirements: `要求${index + 1}`, quantity: index + 1,
    laborFee: index + 0.125, handler: '跟单员', quoteNotes: '', silverPrice: '',
    cadImages: [{ fileToken: String(index), kind: 'cad' }], goldWeight: '', totalGoldWeight: '',
    fineness: '', goldPrice: '', chainLossToGold: '', supplementFee: '', singleTotalPrice: '',
  }))
}

function verifySheet(workbook: ExcelJS.Workbook, name: string, images: Buffer[], supplier: boolean) {
  const sheet = workbook.getWorksheet(name)!
  assert.ok(sheet, `missing sheet ${name}`)
  let headerRow = 0
  sheet.eachRow((row, number) => {
    if (row.getCell(1).value === '序号') headerRow = number
  })
  assert.ok(headerRow)
  const columns = new Map<string, number>()
  sheet.getRow(headerRow).eachCell((cell, column) => columns.set(String(cell.value), column))
  const rows: number[] = []
  sheet.eachRow((row, number) => {
    if (number > headerRow && typeof row.getCell(1).value === 'number') rows.push(number)
  })
  assert.deepEqual(rows.map(row => sheet.getCell(row, columns.get('SKU')!).value ?? ''),
    expectedIndices.map(index => skus[index]), `${name}: SKU order`)
  assert.equal(rows.length, skus.length)
  for (const [position, rowNumber] of rows.entries()) {
    const index = expectedIndices[position]!
    assert.equal(sheet.getCell(rowNumber, 1).value, position + 1)
    assert.equal(sheet.getCell(rowNumber, columns.get(supplier ? '规格' : '生产要求')!).value, `要求${index + 1}`)
    assert.equal(sheet.getCell(rowNumber, columns.get('数量')!).value, index + 1)
    assert.equal(sheet.getCell(rowNumber, columns.get('工费')!).value, index + 0.125)
    if (supplier) {
      const quantity = sheet.getCell(rowNumber, columns.get('数量')!).address
      const labor = sheet.getCell(rowNumber, columns.get('工费')!).address
      const sample = sheet.getCell(rowNumber, columns.get('样品费')!)
      assert.equal(sample.value, index + 0.5)
      const version = sheet.getCell(rowNumber, columns.get('版费')!).address
      assert.deepEqual(sheet.getCell(rowNumber, columns.get('合计')!).value, {
        formula: `${quantity}*${labor}+N(${sample.address})+${version}`,
        result: (index + 1) * (index + 0.125) + (index + 0.5) + (index + 0.25),
      })
    }
    const image = sheet.getImages().find(image => image.range.tl.nativeRow + 1 === rowNumber)
    assert.ok(image, `${name}: image missing at row ${rowNumber}`)
    assert.deepEqual(Buffer.from(workbook.getImage(Number(image.imageId)).buffer as Buffer), images[index])
  }
  assert.equal(sheet.getImages().length, skus.length)
}

for (const mode of ['supplier', 'purchase', 'mixed'] as const) {
  test(`${mode} workbook sorts each sheet naturally by SKU while keeping records and images aligned`, async () => {
    const images = await Promise.all(skus.map((_, index) => sharp({
      create: { width: 2, height: 2, channels: 3, background: { r: index * 20, g: 30, b: 50 } },
    }).png().toBuffer()))
    const options = {
      exportedAt,
      loadImage: async (attachment: { fileToken?: string }) => ({
        buffer: images[Number(attachment.fileToken)]!, contentType: 'image/png',
      }),
    }
    // The first sheet intentionally starts with a later supplier/SKU to preserve existing sheet grouping/order.
    const suppliers = [
      ...supplierRecords('乙供应商', 'S925'), ...supplierRecords('甲供应商', '铜'),
      ...supplierRecords('乙供应商', '铜'),
    ]
    const purchases = [...purchaseRecords('易发配件', 'S925'), ...purchaseRecords('金货供应商', '18K')]
    const original = structuredClone({ suppliers, purchases })
    const result = mode === 'supplier'
      ? await createSupplierContractWorkbook(suppliers, options)
      : mode === 'purchase'
        ? await createPurchaseWorkbook(purchases, options)
        : await createUnifiedSupplierContractWorkbook(suppliers, purchases, options)
    assert.deepEqual({ suppliers, purchases }, original, 'export must not reorder or rewrite caller records')
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(result.buffer as never)
    const supplierNames = ['乙供应商-银', '甲供应商-非银', '乙供应商-非银']
    const purchaseNames = ['易发配件', '金货']
    const names = mode === 'supplier' ? supplierNames : mode === 'purchase' ? purchaseNames : [...supplierNames, ...purchaseNames]
    assert.deepEqual(workbook.worksheets.map(sheet => sheet.name), names)
    for (const name of names) verifySheet(workbook, name, images, supplierNames.includes(name))
  })
}
