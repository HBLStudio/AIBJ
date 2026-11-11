import assert from 'node:assert/strict'
import test from 'node:test'
import ExcelJS from 'exceljs'
import type { LaborReaderExportRow } from './labor-reader-export-row.js'
import {
  createLaborReaderExportWorkbook,
  detectLaborReaderImageExtension,
  laborReaderExportFileName,
  mapWithConcurrency,
  resolveLaborReaderTemplatePath,
} from './labor-reader-export-workbook.js'

const onePixelPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL9aQAAAABJRU5ErkJggg==', 'base64')
const onePixelWebp = Buffer.from('UklGRhwAAABXRUJQVlA4TA8AAAAvAAAAAAcQ/Y/+ByKi/wEA', 'base64')

function row(overrides: Partial<LaborReaderExportRow> = {}): LaborReaderExportRow {
  return {
    sequence: 1,
    orderDate: '2026/09/10',
    supplier: '自营纯银',
    sku: 'SKU-1',
    productionRequirements: '抛光',
    quantity: 8,
    laborFee: 12.5,
    supplierPlateFee: 3,
    note: '备注',
    estimatedLaborFee: 10.2,
    businessCost: 101.5,
    totalCost: 100,
    copperWeight: null,
    silverNoCasting: 0.8,
    silverWeight: 1.2,
    castingFee: 2,
    waxSettingQty: 3,
    handSettingQty: null,
    polishing: 1.5,
    plating: 4,
    welding: 0.5,
    otherFee: 0.2,
    chain: 6,
    profit: 3,
    stoneFee: 5,
    salesPrice: 88,
    customerPlateFee: 20,
    quoteInfo: '采购成本：45.68',
    quoteCost: 45.68,
    attachments: [],
    ...overrides,
  }
}

function cellTexts(sheet: ExcelJS.Worksheet) {
  const texts: string[] = []
  sheet.eachRow({ includeEmpty: true }, (sheetRow) => {
    sheetRow.eachCell({ includeEmpty: true }, (cell) => {
      const value = cell.value
      if (value && typeof value === 'object' && 'formula' in value) {
        texts.push(String((value as { formula?: string }).formula ?? ''))
        return
      }
      texts.push(String(value ?? ''))
    })
  })
  return texts.join('\n')
}

test('confirmed labor export keeps three-place unit prices, zero and missing values with other formats unchanged', async () => {
  const template = new ExcelJS.Workbook()
  await template.xlsx.readFile(resolveLaborReaderTemplatePath())
  const result = await createLaborReaderExportWorkbook([
    row({ laborFee: 12.345, supplierPlateFee: 1.23 }),
    row({ sequence: 2, laborFee: 0 }),
    row({ sequence: 3, laborFee: null }),
  ], {})
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  const sheet = workbook.worksheets[0]!
  assert.deepEqual(['H2', 'H3', 'H4'].map((address) => sheet.getCell(address).value), [12.345, 0, null])
  for (const address of ['H2', 'H3', 'H4']) assert.match(sheet.getCell(address).numFmt, /0\.000(?!0)/)
  assert.match(sheet.getCell('H2').numFmt, /￥|¥/)
  assert.equal(sheet.getCell('I2').value, 1.23)
  for (const address of ['I2', 'K2', 'M2', 'AB2']) {
    assert.equal(sheet.getCell(address).numFmt, template.worksheets[0]!.getCell(address).numFmt)
  }
})

test('mapWithConcurrency keeps order and overlaps work', async () => {
  let inFlight = 0
  let maxInFlight = 0
  const result = await mapWithConcurrency([1, 2, 3, 4], 2, async (value) => {
    inFlight += 1
    maxInFlight = Math.max(maxInFlight, inFlight)
    await new Promise((resolve) => setTimeout(resolve, 20))
    inFlight -= 1
    return value * 10
  })
  assert.deepEqual(result, [10, 20, 30, 40])
  assert.ok(maxInFlight >= 2)
})

test('read-only workbook skips product images entirely', async () => {
  let loadCount = 0
  await createLaborReaderExportWorkbook([
    row({ attachments: [{ name: 'one.png', fileToken: 'tok-1' }] }),
    row({ sequence: 2, sku: 'SKU-2', attachments: [{ name: 'two.png', fileToken: 'tok-2' }] }),
  ], {
    loadImage: async () => {
      loadCount += 1
      return { buffer: onePixelPng, contentType: 'image/png' }
    },
  })
  assert.equal(loadCount, 0)
})

test('detects image extensions used by labor reader export', () => {
  assert.equal(detectLaborReaderImageExtension('image/jpeg', 'image.jpg'), 'jpeg')
  assert.equal(detectLaborReaderImageExtension('', 'image.webp'), 'webp')
  assert.equal(detectLaborReaderImageExtension('image/png', ''), 'png')
})

test('workbook fills the 确认工费 template and overwrites K/M with AIBJ values', async () => {
  const result = await createLaborReaderExportWorkbook([
    row({ attachments: [{ name: 'one.png', fileToken: 'tok-1' }] }),
    row({ sequence: 2, sku: 'SKU-2', laborFee: 9, supplierPlateFee: 1, customerPlateFee: 8 }),
  ], {
    exportedAt: new Date('2026-09-17T02:00:00.000Z'),
    templatePath: resolveLaborReaderTemplatePath(),
    loadImage: async () => ({ buffer: onePixelPng, contentType: 'image/png' }),
  })
  assert.equal(result.fileName, laborReaderExportFileName(new Date('2026-09-17T02:00:00.000Z')))
  assert.match(result.fileName, /^确认工费_20260917\.xlsx$/)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  const sheet = workbook.worksheets[0]
  assert.ok(sheet)
  assert.equal(sheet.getCell('A1').value, '序号')
  assert.equal(sheet.getCell('A2').value, 1)
  assert.equal(sheet.getCell('A3').value, 2)
  assert.equal(sheet.getCell('D2').value, 'SKU-1')
  assert.equal(sheet.getCell('D3').value, 'SKU-2')
  assert.equal(sheet.getCell('H2').value, 12.5)
  assert.equal(sheet.getCell('I2').value, 3)
  assert.equal(sheet.getCell('K2').value, 10.2)
  assert.equal(sheet.getCell('L2').value, 101.5)
  assert.equal(sheet.getCell('M2').value, 100)
  assert.equal(sheet.getCell('AB2').value, 20)
  assert.equal(sheet.getCell('AB3').value, 8)
  assert.doesNotMatch(cellTexts(sheet), /ROW\(\)-3|\*7\.6/)
  assert.equal(sheet.getImages().length, 0)
})

test('workbook skips missing product images instead of failing the export', async () => {
  const result = await createLaborReaderExportWorkbook([row({ attachments: [{ name: 'missing.png', fileToken: 'tok' }] })], {
    loadImage: async () => null,
  })
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  assert.equal(workbook.worksheets[0]?.getImages().length, 0)
  assert.equal(workbook.worksheets[0]?.getCell('A2').value, 1)
})

test('workbook does not embed webp product images', async () => {
  const result = await createLaborReaderExportWorkbook([row({ attachments: [{ name: 'shot.webp', fileToken: 'tok' }] })], {
    loadImage: async () => ({ buffer: onePixelWebp, contentType: 'image/webp' }),
  })
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  assert.equal(workbook.worksheets[0]?.getImages().length, 0)
})

test('workbook rejects empty selections and missing templates', async () => {
  await assert.rejects(createLaborReaderExportWorkbook([], { loadImage: async () => null }), /labor_reader_export_empty/)
  await assert.rejects(
    createLaborReaderExportWorkbook([row()], { templatePath: 'C:\\missing\\确认工费.xlsx', loadImage: async () => null }),
    /labor_reader_template_missing/,
  )
})
