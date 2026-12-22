import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import ExcelJS from 'exceljs'
import { ONE_BY_ONE_PNG } from '../../shared/test-image-bytes.js'
import { formatContractExportSupplierNotes, withSilverInventoryRemark } from './contract-export-notes.js'
import { cellText, templateLayout } from './contract-export-template.js'
import {
  createSupplierContractWorkbook,
  resolveContractTemplatePath,
  type ContractExportRecord,
} from './contract-export-workbook.js'
import {
  createPurchaseWorkbook,
  resolvePurchaseTemplatePath,
  type PurchaseExportRecord,
} from './purchase-export-workbook.js'

const NOTE_HEADER = '供应商备注汇总'
const notes = withSilverInventoryRemark('我们提供银胚', formatContractExportSupplierNotes([
  { body: '工费供应商备注', createdAt: '2026-11-07T02:00:00.000Z' },
  { body: '报价供应商备注', createdAt: '2026-11-07T01:00:00.000Z' },
  { body: '不消耗银库存', createdAt: '2026-11-07T03:00:00.000Z' },
]))
const options = {
  exportedAt: new Date('2026-11-07T04:00:00.000Z'),
  loadImage: async () => ({ buffer: ONE_BY_ONE_PNG, contentType: 'image/png' }),
}

function contractRecord(overrides: Partial<ContractExportRecord> = {}): ContractExportRecord {
  return {
    material: 'S925', supplier: '供应商甲', sku: 'SKU-1', productionRequirements: '我们提供银胚',
    quantity: 2, laborFee: 10, versionFee: 1, orderType: '大货', handler: '跟单员', quoteNotes: notes,
    cadImages: [{ fileToken: 'cad', kind: 'cad' }], supplierRemarkImages: [{ fileToken: 'note-image' }],
    silverPrice: '', stoneWeight: '', singleSilverWeight: '', totalSilverWeight: '',
    ...overrides,
  }
}

function purchaseRecord(overrides: Partial<PurchaseExportRecord> = {}): PurchaseExportRecord {
  return {
    material: 'S925', supplier: '易发配件', followerSku: 'SKU-2', followerRequirements: '我们提供银胚',
    quantity: 3, silverPrice: 16, laborFee: 12, handler: '跟单员', quoteNotes: notes,
    cadImages: [{ fileToken: 'cad', kind: 'cad' }], goldWeight: '', totalGoldWeight: '', fineness: '',
    goldPrice: '', chainLossToGold: '', supplementFee: '', singleTotalPrice: '',
    ...overrides,
  }
}

function headers(sheet: ExcelJS.Worksheet) {
  const { headerRow } = templateLayout(sheet)
  return Array.from({ length: sheet.columnCount }, (_, index) => cellText(sheet.getCell(headerRow, index + 1).value))
}

function assertRenamedHeader(sheet: ExcelJS.Worksheet, source: ExcelJS.Worksheet) {
  const original = headers(source)
  assert.deepEqual(headers(sheet), [...original.map((header) => header === '备注' ? NOTE_HEADER : header), '', '匹配码'])
  assert.equal(headers(sheet).includes('备注'), false)
  assert.equal(sheet.getColumn(sheet.columnCount - 1).hidden, false)
  assert.equal(sheet.getColumn(sheet.columnCount).hidden, true)
  for (let column = 1; column <= source.columnCount; column += 1) {
    assert.equal(sheet.getColumn(column).width, source.getColumn(column).width, `${sheet.name} column ${column}`)
  }
}

function imageColumns(sheet: ExcelJS.Worksheet) {
  return sheet.getImages().map((image) => image.range.tl.nativeCol).sort((a, b) => a - b)
}

test('real supplier exports rename Q3 on every silver/non-silver and cloned supplier sheet, preserving notes and images', async () => {
  const template = new ExcelJS.Workbook()
  await template.xlsx.readFile(resolveContractTemplatePath())
  const source = template.getWorksheet('模板')!
  assert.equal(source.getCell('Q3').value, '备注')
  const result = await createSupplierContractWorkbook([
    contractRecord(),
    contractRecord({ material: '铜', sku: 'SKU-COPPER' }),
    contractRecord({ supplier: '供应商乙', sku: 'SKU-OTHER' }),
  ], options)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  assert.deepEqual(workbook.worksheets.map((sheet) => sheet.name), ['供应商甲-银', '供应商甲-非银', '供应商乙-银'])
  for (const [index, sheet] of workbook.worksheets.entries()) {
    assertRenamedHeader(sheet, source)
    assert.equal(sheet.columnCount, 19)
    assert.equal(sheet.getCell('R3').value, null)
    assert.equal(sheet.getColumn('R').hidden, false)
    assert.equal(sheet.getCell('S3').value, '匹配码')
    assert.equal(sheet.getColumn('S').hidden, true)
    assert.equal(sheet.getCell('Q3').value, NOTE_HEADER)
    assert.equal(sheet.getCell('Q4').value, '报价供应商备注\n工费供应商备注\n不消耗银库存')
    assert.equal(sheet.getCell('C4').value, ['SKU-1', 'SKU-COPPER', 'SKU-OTHER'][index])
    assert.equal(sheet.getCell('F4').value, 2)
    assert.equal(sheet.getCell('D3').value, '图片')
    assert.equal(sheet.getCell('L3').value, '样品费')
    assert.equal(sheet.getCell('M3').value, '版费')
    assert.equal(sheet.getCell('N3').value, '合计')
    assert.deepEqual(imageColumns(sheet), [3])
    assert.deepEqual(sheet.getCell('N4').value, { formula: 'F4*G4+N(L4)+M4', result: 21 })
  }
})

test('real purchase exports rename K3 in place and preserve the gold sheet without adding a notes column', async () => {
  const template = new ExcelJS.Workbook()
  await template.xlsx.readFile(resolvePurchaseTemplatePath())
  assert.equal(template.getWorksheet('易发配件')!.getCell('K3').value, '备注')
  const result = await createPurchaseWorkbook([
    purchaseRecord(),
    purchaseRecord({ material: '18K', supplier: '其他供应商', followerSku: 'SKU-GOLD', quantity: 2, goldWeight: 1.5 }),
  ], options)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  assert.deepEqual(workbook.worksheets.map((sheet) => sheet.name), ['易发配件', '金货'])
  for (const sheet of workbook.worksheets) {
    assertRenamedHeader(sheet, template.getWorksheet(sheet.name)!)
    assert.deepEqual(imageColumns(sheet), [2])
    assert.equal(sheet.getCell(templateLayout(sheet).headerRow, 3).value, 'CAD图')
  }
  const accessory = workbook.getWorksheet('易发配件')!
  assert.equal(accessory.getCell('H3').value, '工费')
  assert.equal(accessory.getCell('I3').value, '样品费')
  assert.equal(accessory.getCell('J3').value, '跟单员')
  assert.equal(accessory.getCell('K3').value, NOTE_HEADER)
  assert.equal(accessory.getCell('I4').value, '')
  assert.equal(accessory.getCell('K4').value, '报价供应商备注\n工费供应商备注\n不消耗银库存')
  assert.equal(accessory.getCell('D4').value, 'SKU-2')
  assert.equal(accessory.getCell('G4').value, 3)
  const gold = workbook.getWorksheet('金货')!
  assert.equal(headers(gold).includes(NOTE_HEADER), false)
  assert.equal(gold.getCell('D3').value, 'SKU-GOLD')
  assert.equal(gold.getCell('F3').value, 2)
  assert.equal(gold.getCell('G3').value, 1.5)
})

for (const kind of ['supplier', 'purchase'] as const) {
  test(`${kind} workbook accepts templates already using the new header and preserves empty note cells`, async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'aibj-supplier-note-header-'))
    try {
      const template = new ExcelJS.Workbook()
      await template.xlsx.readFile(kind === 'supplier' ? resolveContractTemplatePath() : resolvePurchaseTemplatePath())
      const source = template.getWorksheet(kind === 'supplier' ? '模板' : '易发配件')!
      source.getCell(kind === 'supplier' ? 'Q3' : 'K3').value = NOTE_HEADER
      const templatePath = path.join(directory, 'template.xlsx')
      await template.xlsx.writeFile(templatePath)
      const records = kind === 'supplier'
        ? [contractRecord(), contractRecord({ sku: 'EMPTY', quoteNotes: '' })]
        : [purchaseRecord(), purchaseRecord({ followerSku: 'EMPTY', quoteNotes: '' })]
      const result = kind === 'supplier'
        ? await createSupplierContractWorkbook(records as ContractExportRecord[], { ...options, templatePath })
        : await createPurchaseWorkbook(records as PurchaseExportRecord[], { ...options, templatePath })
      const workbook = new ExcelJS.Workbook()
      await workbook.xlsx.load(result.buffer as never)
      const sheet = workbook.worksheets[0]!
      assertRenamedHeader(sheet, source)
      const column = kind === 'supplier' ? 'Q' : 'K'
      const skuColumn = kind === 'supplier' ? 'C' : 'D'
      const notesBySku = new Map([4, 5].map(row => [
        sheet.getCell(`${skuColumn}${row}`).text, sheet.getCell(`${column}${row}`).value,
      ]))
      assert.equal(notesBySku.get(kind === 'supplier' ? 'SKU-1' : 'SKU-2'), notes)
      assert.equal(notesBySku.get('EMPTY'), '')
      assert.deepEqual(imageColumns(sheet), kind === 'supplier' ? [3, 3] : [2, 2])
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
}
