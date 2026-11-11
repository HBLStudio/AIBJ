import assert from 'node:assert/strict'
import test from 'node:test'
import ExcelJS from 'exceljs'
import { createUnifiedSupplierContractWorkbook } from './unified-contract-export-workbook.js'
import { type ContractExportRecord } from './contract-export-workbook.js'
import { type PurchaseExportRecord } from './purchase-export-workbook.js'

function supplierRecord(overrides: Partial<ContractExportRecord> = {}): ContractExportRecord {
  return {
    material: 'S925', supplier: '普通供应商', sku: 'SUPPLIER-SKU', productionRequirements: '抛光', quantity: 2,
    laborFee: 10, versionFee: 1, orderType: '大货', handler: '跟单员', quoteNotes: '', cadImages: [], supplierRemarkImages: [],
    silverPrice: '', stoneWeight: '', singleSilverWeight: '', totalSilverWeight: '', ...overrides,
  }
}

function purchaseRecord(overrides: Partial<PurchaseExportRecord> = {}): PurchaseExportRecord {
  return {
    material: 'S925', supplier: '易发配件', followerSku: 'PURCHASE-SKU', followerRequirements: '跟单要求', quantity: 3,
    silverPrice: 16, laborFee: 12, handler: '跟单员', quoteNotes: '', cadImages: [], goldWeight: '', totalGoldWeight: '', fineness: '',
    goldPrice: '', chainLossToGold: '', supplementFee: '', singleTotalPrice: '', ...overrides,
  }
}

test('mixed supplier, accessory and gold sheets retain three-place labor prices after merging', async () => {
  const result = await createUnifiedSupplierContractWorkbook(
    [supplierRecord({ laborFee: 12.345, quantity: 100, versionFee: 1.23 })],
    [
      purchaseRecord({ laborFee: 0 }),
      purchaseRecord({ material: '18K', supplier: '金货供应商', laborFee: 0.001, singleTotalPrice: 123.45 }),
    ],
    { loadImage: async () => null },
  )
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  for (const [name, address, expected] of [
    ['普通供应商-银', 'G4', 12.345], ['易发配件', 'H4', 0], ['金货', 'K3', 0.001],
  ] as const) {
    const cell = workbook.getWorksheet(name)!.getCell(address)
    assert.equal(cell.value, expected)
    assert.match(cell.numFmt, /0\.000(?!0)/)
  }
  const supplier = workbook.getWorksheet('普通供应商-银')!
  assert.equal(supplier.getCell('L4').value, 1.23)
  assert.deepEqual(supplier.getCell('M4').value, { formula: 'F4*G4+L4', result: 100 * 12.345 + 1.23 })
  assert.doesNotMatch(supplier.getCell('M4').numFmt, /0\.000/)
  assert.equal(workbook.getWorksheet('金货')!.getCell('N3').value, 123.45)
})

test('mixed export produces one supplier-contract workbook with separate sheets', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aXcAAAAASUVORK5CYII=', 'base64')
  const result = await createUnifiedSupplierContractWorkbook(
    [supplierRecord({ cadImages: [{ fileToken: 'supplier-image', kind: 'cad' }] })],
    [purchaseRecord({ cadImages: [{ fileToken: 'purchase-image', kind: 'cad' }] })],
    {
      exportedAt: new Date('2026-11-06T00:00:00.000Z'),
      loadImage: async () => ({ buffer: png, contentType: 'image/png' }),
    },
  )
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  assert.match(result.fileName, /^供应商合同_\d{14}\.xlsx$/)
  assert.deepEqual(workbook.worksheets.map((sheet) => sheet.name), ['普通供应商-银', '易发配件'])
  assert.equal(workbook.getWorksheet('普通供应商-银')?.getCell('C4').value, 'SUPPLIER-SKU')
  assert.equal(workbook.getWorksheet('易发配件')?.getCell('D4').value, 'PURCHASE-SKU')
  assert.equal(workbook.getWorksheet('普通供应商-银')?.getImages().length, 1)
  assert.equal(workbook.getWorksheet('易发配件')?.getImages().length, 1)
})
