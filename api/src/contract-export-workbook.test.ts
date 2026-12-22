import assert from 'node:assert/strict'
import test from 'node:test'
import ExcelJS from 'exceljs'
import { applyContractExportPrintSetup } from './contract-export-print.js'
import {
  CONTRACT_EXPORT_BODY_FONT_SIZE,
  CONTRACT_EXPORT_FONT_NAME,
  CONTRACT_EXPORT_TITLE_FONT_SIZE,
  contractExportSheetName,
  createSupplierContractWorkbook,
  detectImageExtension,
  groupContractExportRecords,
  resolveContractTemplatePath,
  type ContractExportRecord,
} from './contract-export-workbook.js'

function record(overrides: Partial<ContractExportRecord> = {}): ContractExportRecord {
  return {
    material: 'S925',
    supplier: '银供应商',
    sku: 'SKU-S',
    productionRequirements: '抛光',
    quantity: 2,
    laborFee: 10,
    versionFee: 1,
    orderType: '大货',
    handler: '跟单',
    quoteNotes: '',
    cadImages: [],
    supplierRemarkImages: [],
    silverPrice: '',
    stoneWeight: '',
    singleSilverWeight: '',
    totalSilverWeight: '',
    ...overrides,
  }
}

test('supplier contract keeps three-place labor prices and the existing plate fee and total formats', async () => {
  const template = new ExcelJS.Workbook()
  await template.xlsx.readFile(resolveContractTemplatePath())
  const result = await createSupplierContractWorkbook([
    record({ laborFee: 12.345, versionFee: 1.23, sampleFee: 35.5, quantity: 100 }),
    record({ laborFee: 0, versionFee: 0, sampleFee: 0 }),
  ], { loadImage: async () => null })
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  const sheet = workbook.worksheets[0]!
  assert.equal(sheet.getCell('G4').value, 12.345)
  assert.equal(sheet.getCell('G5').value, 0)
  assert.match(sheet.getCell('G4').numFmt, /0\.000(?!0)/)
  assert.match(sheet.getCell('G5').numFmt, /0\.000(?!0)/)
  assert.match(sheet.getCell('G4').numFmt, /￥|¥/)
  assert.equal(sheet.getCell('L4').numFmt, template.worksheets[0]!.getCell('L4').numFmt)
  assert.equal(sheet.getCell('M4').numFmt, template.worksheets[0]!.getCell('M4').numFmt)
  assert.equal(sheet.getCell('N4').numFmt, template.worksheets[0]!.getCell('N4').numFmt)
  assert.equal(sheet.getCell('L4').value, 35.5)
  assert.equal(sheet.getCell('M4').value, 1.23)
  assert.deepEqual(sheet.getCell('N4').value, { formula: 'F4*G4+N(L4)+M4', result: 1271.23 })
  assert.equal(sheet.getCell('L5').value, 0)
  assert.deepEqual(sheet.getCell('N5').value, { formula: 'F5*G5+N(L5)+M5' })
  assert.deepEqual(sheet.getCell('N6').value, { formula: 'SUM(N4:N5)', result: 1271.23 })
})

test('contract-only issue skips image loading and workbook media', async () => {
  let loadCount = 0
  const result = await createSupplierContractWorkbook([
    record({ cadImages: [{ fileToken: 'must-not-load', kind: '设计稿' }] }),
  ], {
    includeImages: false,
    loadImage: async () => { loadCount += 1; throw new Error('unreadable image') },
  })
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  assert.equal(loadCount, 0)
  assert.equal(workbook.worksheets[0]!.getImages().length, 0)
})

test('groups the same supplier by 银 vs 非银 using detail material', () => {
  const groups = groupContractExportRecords([
    record({ sku: 'A' }),
    record({ sku: 'B', supplier: '银供应商' }),
    record({ material: '不锈钢', supplier: '银供应商', sku: 'C' }),
    record({ material: '不锈钢', supplier: '佳思不锈钢', sku: 'D' }),
    record({ material: '', supplier: '银供应商', sku: 'E' }),
  ])
  assert.equal(groups.length, 3)
  assert.equal(groups[0]?.templateSheetName, '银')
  assert.equal(groups[0]?.supplier, '银供应商')
  assert.deepEqual(groups[0]?.records.map((item) => item.sku), ['A', 'B'])
  assert.equal(groups[1]?.templateSheetName, '非银')
  assert.equal(groups[1]?.supplier, '银供应商')
  assert.deepEqual(groups[1]?.records.map((item) => item.sku), ['C', 'E'])
  assert.equal(groups[2]?.supplier, '佳思不锈钢')
  assert.deepEqual(groups[2]?.records.map((item) => item.sku), ['D'])
})

test('sheet names are 供应商-银 or 供应商-非银, never 模板 or -2', () => {
  assert.equal(contractExportSheetName('广州番禺玉锦福', 'S925'), '广州番禺玉锦福-银')
  assert.equal(contractExportSheetName('广州番禺玉锦福', '铜'), '广州番禺玉锦福-非银')
  assert.equal(contractExportSheetName('向先生', ''), '向先生-非银')
  const used = new Set<string>()
  assert.equal(contractExportSheetName('向先生', 'S925', used), '向先生-银')
  assert.equal(contractExportSheetName('向先生', '铜', used), '向先生-非银')
  assert.deepEqual([...used], ['向先生-银', '向先生-非银'])
})

test('detects image extensions used by contract export', () => {
  assert.equal(detectImageExtension('image/png'), 'png')
  assert.equal(detectImageExtension('image/jpeg'), 'jpeg')
  assert.equal(detectImageExtension('image/webp'), 'webp')
  assert.equal(detectImageExtension(undefined, 'cad.gif'), 'gif')
})

test('workbook rejects empty selections and missing templates', async () => {
  await assert.rejects(createSupplierContractWorkbook([], { loadImage: async () => null }), /contract_export_empty/)
  await assert.rejects(
    createSupplierContractWorkbook([record()], { templatePath: 'C:\\missing\\发单模板.xlsx', loadImage: async () => null }),
    /contract_template_missing/,
  )
})

test('fills the real 发单模板 for silver and stainless groups', async () => {
  const templatePath = resolveContractTemplatePath()
  const exportedAt = new Date('2026-09-10T02:00:00.000Z')
  const result = await createSupplierContractWorkbook(
    [
      record({
        sku: 'SKU-S925',
        quoteNotes: '备注图省略',
        sampleFee: 5.5,
        silverPrice: 16,
        stoneWeight: 0.6,
        singleSilverWeight: 2,
        totalSilverWeight: 4,
      }),
      record({ material: '不锈钢', supplier: '佳思不锈钢', sku: 'SKU-SS', quantity: 3, laborFee: 8, versionFee: 2 }),
    ],
    { exportedAt, templatePath, loadImage: async () => null },
  )
  assert.match(result.fileName, /^供应商合同_\d{14}\.xlsx$/)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  assert.deepEqual(workbook.worksheets.map((sheet) => sheet.name), ['银供应商-银', '佳思不锈钢-非银'])
  const silver = workbook.getWorksheet('银供应商-银')
  const stainless = workbook.getWorksheet('佳思不锈钢-非银')
  assert.equal(silver?.getCell('C4').value, 'SKU-S925')
  assert.equal(silver?.getCell('A2').value, '下单时间：2026-9-10\n最晚交期：2026-9-30\n供应商:银供应商')
  assert.equal(silver?.getCell('G4').value, 10)
  assert.equal(silver?.getCell('H4').value, '')
  assert.equal(silver?.getCell('I4').value, 0.6)
  assert.doesNotMatch(String(silver?.getCell('I4').numFmt ?? ''), /¥|￥/)
  assert.match(String(silver?.getCell('G4').numFmt ?? ''), /¥|￥/)
  assert.doesNotMatch(String(silver?.getCell('J4').numFmt ?? ''), /¥|￥/)
  assert.doesNotMatch(String(silver?.getCell('K4').numFmt ?? ''), /¥|￥/)
  assert.equal(silver?.getCell('K4').value, 4)
  assert.equal(silver?.getCell('L4').value, 5.5)
  assert.equal(silver?.getCell('M4').value, 1)
  assert.equal(silver?.getCell('Q4').value, '备注图省略')
  assert.deepEqual(silver?.getCell('J4').value, { formula: 'K4/F4', result: 2 })
  assert.deepEqual(silver?.getCell('N4').value, { formula: 'F4*G4+N(L4)+M4', result: 26.5 })
  assert.equal((silver?.getCell('K5').value as { formula?: string } | undefined)?.formula, 'SUM(K4:K4)')
  assert.equal(stainless?.getCell('C4').value, 'SKU-SS')
  assert.equal(stainless?.getCell('A2').value, '下单时间：2026-9-10\n最晚交期：2026-9-20\n供应商:佳思不锈钢')
  assert.equal(stainless?.getCell('F4').value, 3)
  assert.equal(stainless?.getCell('G4').value, 8)
  assert.equal(stainless?.getCell('H4').value, '')
  assert.equal(stainless?.getCell('J4').value, '')
  assert.equal(stainless?.getCell('K4').value, '')
  assert.equal(stainless?.getCell('M4').value, 2)
  assert.equal(stainless?.pageSetup.printArea, 'A1:Q5')
  assert.equal(silver?.pageSetup.printArea, 'A1:Q5')
  assert.equal(silver?.pageSetup.orientation, 'portrait')
  assert.equal(stainless?.pageSetup.orientation, 'portrait')
  assert.equal(silver?.pageSetup.fitToPage, true)
  assert.equal(silver?.pageSetup.fitToWidth, 1)
  assert.equal(silver?.pageSetup.fitToHeight, 1)
  assert.equal(silver?.pageSetup.printTitlesRow, '1:3')
  assert.equal(cellTextAt(silver, 'SKU-S925'), 'SKU-S925')
  assert.equal(cellTextAt(stainless, 'SKU-SS'), 'SKU-SS')
})

test('单个银重 is 总银重/数量 and stays blank without 总银重', async () => {
  const templatePath = resolveContractTemplatePath()
  const result = await createSupplierContractWorkbook(
    [
      record({ sku: 'SKU-FORMULA', quantity: 30, totalSilverWeight: 276 }),
      record({ material: '铜', supplier: '铜供应商', sku: 'SKU-EMPTY', quantity: 30, totalSilverWeight: '' }),
    ],
    { templatePath, loadImage: async () => null },
  )
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  const silver = workbook.getWorksheet('银供应商-银')
  const copper = workbook.getWorksheet('铜供应商-非银')
  assert.equal(silver?.getCell('F4').value, 30)
  assert.equal(silver?.getCell('K4').value, 276)
  assert.deepEqual(silver?.getCell('J4').value, { formula: 'K4/F4', result: 9.2 })
  assert.equal(copper?.getCell('K4').value, '')
  assert.equal(copper?.getCell('J4').value, '')
})

test('print area covers all six data rows through 合计 instead of the template A1:Q6', async () => {
  const templatePath = resolveContractTemplatePath()
  const result = await createSupplierContractWorkbook(
    [1, 2, 3, 4, 5, 6].map((index) => record({ sku: `SKU-${index}` })),
    { templatePath, loadImage: async () => null },
  )
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  const sheet = workbook.getWorksheet('银供应商-银')
  assert.equal(sheet?.getCell('A4').value, 1)
  assert.equal(sheet?.getCell('A9').value, 6)
  assert.equal(sheet?.getCell('C9').value, 'SKU-6')
  assert.equal(String(sheet?.getCell('A10').value ?? ''), '合计：')
  assert.equal(sheet?.pageSetup.printArea, 'A1:Q10')
  assert.equal(sheet?.pageSetup.orientation, 'portrait')
  assert.equal(sheet?.pageSetup.fitToPage, true)
  assert.equal(sheet?.pageSetup.fitToWidth, 1)
  assert.equal(sheet?.pageSetup.fitToHeight, 1)
  assert.equal(sheet?.pageSetup.printTitlesRow, '1:3')
  assert.notEqual(sheet?.pageSetup.printArea, 'A1:Q6')
})

test('seven SKUs keep a print area through 合计 and may span a second page', async () => {
  const templatePath = resolveContractTemplatePath()
  const result = await createSupplierContractWorkbook(
    [1, 2, 3, 4, 5, 6, 7].map((index) => record({ sku: `SKU-${index}` })),
    { templatePath, loadImage: async () => null },
  )
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  const sheet = workbook.getWorksheet('银供应商-银')
  assert.equal(sheet?.getCell('A10').value, 7)
  assert.equal(sheet?.pageSetup.printArea, 'A1:Q11')
  assert.equal(sheet?.pageSetup.fitToHeight, 2)
})

test('print setup maps header width and paginates after six data rows', () => {
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('测试')
  sheet.getCell('A3').value = '序号'
  sheet.getCell('T3').value = '供应商截图'
  applyContractExportPrintSetup(sheet, 3, 10, 6)
  assert.equal(sheet.pageSetup.printArea, 'A1:T10')
  assert.equal(sheet.pageSetup.orientation, 'portrait')
  assert.equal(sheet.pageSetup.fitToHeight, 1)
  applyContractExportPrintSetup(sheet, 3, 18, 14)
  assert.equal(sheet.pageSetup.printArea, 'A1:T18')
  assert.equal(sheet.pageSetup.orientation, 'portrait')
  assert.equal(sheet.pageSetup.fitToHeight, 3)
})

test('splits the same supplier onto 银 and 非银 sheets without 模板 or -2', async () => {
  const templatePath = resolveContractTemplatePath()
  const result = await createSupplierContractWorkbook(
    [
      record({ sku: 'SKU-S925', supplier: '广州番禺玉锦福' }),
      record({ sku: 'SKU-SS', material: '不锈钢', supplier: '广州番禺玉锦福' }),
    ],
    { templatePath, loadImage: async () => null },
  )
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  assert.deepEqual(workbook.worksheets.map((sheet) => sheet.name), ['广州番禺玉锦福-银', '广州番禺玉锦福-非银'])
  assert.equal(workbook.getWorksheet('广州番禺玉锦福-银')?.getCell('C4').value, 'SKU-S925')
  assert.equal(workbook.getWorksheet('广州番禺玉锦福-非银')?.getCell('C4').value, 'SKU-SS')
})

test('clones a second silver supplier onto its own sheet without dropping the first', async () => {
  const templatePath = resolveContractTemplatePath()
  const result = await createSupplierContractWorkbook(
    [
      record({ sku: 'SKU-A', supplier: '银供应商甲' }),
      record({ sku: 'SKU-B', supplier: '银供应商乙' }),
    ],
    { templatePath, loadImage: async () => null },
  )
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  assert.deepEqual(workbook.worksheets.map((sheet) => sheet.name), ['银供应商甲-银', '银供应商乙-银'])
  assert.equal(workbook.getWorksheet('银供应商甲-银')?.getCell('C4').value, 'SKU-A')
  assert.equal(workbook.getWorksheet('银供应商乙-银')?.getCell('C4').value, 'SKU-B')
})

test('exported cells use 微软雅黑, 14pt on the first three rows and 12pt elsewhere', async () => {
  const templatePath = resolveContractTemplatePath()
  const result = await createSupplierContractWorkbook(
    [
      record({ sku: 'SKU-FONT', productionRequirements: '抛光' }),
      record({ sku: 'SKU-FONT-2' }),
      record({ sku: 'SKU-FONT-3' }),
    ],
    { templatePath, loadImage: async () => null },
  )
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  const sheet = workbook.getWorksheet('银供应商-银')
  assert.equal(sheet?.getCell('A1').font?.name, CONTRACT_EXPORT_FONT_NAME)
  assert.equal(sheet?.getCell('A1').font?.bold, true)
  assert.equal(sheet?.getCell('A1').font?.size, CONTRACT_EXPORT_TITLE_FONT_SIZE)
  assert.equal(sheet?.getCell('A2').font?.size, CONTRACT_EXPORT_TITLE_FONT_SIZE)
  assert.equal(sheet?.getCell('A3').font?.size, CONTRACT_EXPORT_TITLE_FONT_SIZE)
  assert.equal(sheet?.getCell('Q3').font?.name, CONTRACT_EXPORT_FONT_NAME)
  assert.equal(sheet?.getCell('Q3').font?.size, CONTRACT_EXPORT_TITLE_FONT_SIZE)
  assert.equal(sheet?.getCell('C4').font?.name, CONTRACT_EXPORT_FONT_NAME)
  assert.equal(sheet?.getCell('C4').font?.size, CONTRACT_EXPORT_BODY_FONT_SIZE)
  assert.equal(sheet?.getCell('E4').font?.name, CONTRACT_EXPORT_FONT_NAME)
  assert.equal(sheet?.getCell('E4').font?.size, CONTRACT_EXPORT_BODY_FONT_SIZE)
  assert.equal(sheet?.getCell('G4').font?.name, CONTRACT_EXPORT_FONT_NAME)
  assert.equal(sheet?.getCell('G4').font?.size, CONTRACT_EXPORT_BODY_FONT_SIZE)
  assert.equal(sheet?.getCell('M4').font?.name, CONTRACT_EXPORT_FONT_NAME)
  assert.equal(sheet?.getCell('M4').font?.size, CONTRACT_EXPORT_BODY_FONT_SIZE)
  assert.equal(sheet?.getCell('C6').font?.size, CONTRACT_EXPORT_BODY_FONT_SIZE)
  assert.equal(sheet?.getCell('A7').font?.size, CONTRACT_EXPORT_BODY_FONT_SIZE)
  assert.equal(String(sheet?.getCell('A7').value ?? '').startsWith('合计'), true)
  assert.equal(sheet?.getCell('E4').font?.scheme, undefined)
  const names = new Set<string>()
  const sizesByRow = new Map<number, Set<number>>()
  sheet?.eachRow({ includeEmpty: true }, (row) => {
    row.eachCell({ includeEmpty: true }, (cell) => {
      if (cell.font?.name) names.add(cell.font.name)
      if (cell.font?.size) {
        const sizes = sizesByRow.get(row.number) ?? new Set<number>()
        sizes.add(cell.font.size)
        sizesByRow.set(row.number, sizes)
      }
    })
  })
  assert.deepEqual([...names], [CONTRACT_EXPORT_FONT_NAME])
  assert.deepEqual([...(sizesByRow.get(1) ?? [])], [CONTRACT_EXPORT_TITLE_FONT_SIZE])
  assert.deepEqual([...(sizesByRow.get(2) ?? [])], [CONTRACT_EXPORT_TITLE_FONT_SIZE])
  assert.deepEqual([...(sizesByRow.get(3) ?? [])], [CONTRACT_EXPORT_TITLE_FONT_SIZE])
  for (const [rowNumber, sizes] of sizesByRow) {
    if (rowNumber <= 3) continue
    assert.deepEqual([...sizes], [CONTRACT_EXPORT_BODY_FONT_SIZE], `row ${rowNumber}`)
  }
  const theme = String((workbook.model as unknown as { themes?: { theme1?: string } }).themes?.theme1 ?? '')
  assert.match(theme, /typeface="微软雅黑"/)
  assert.doesNotMatch(theme, /typeface="Calibri"/)
})

test('names a single supplier group 供应商-银 instead of 模板', async () => {
  const templatePath = resolveContractTemplatePath()
  const result = await createSupplierContractWorkbook([record({ sku: 'SKU-ONLY' })], {
    templatePath,
    loadImage: async () => null,
  })
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  assert.deepEqual(workbook.worksheets.map((sheet) => sheet.name), ['银供应商-银'])
  assert.equal(workbook.getWorksheet('银供应商-银')?.getCell('C4').value, 'SKU-ONLY')
})

test('keeps the user template column widths, row heights and 17-column header', async () => {
  const templatePath = resolveContractTemplatePath()
  const template = new ExcelJS.Workbook()
  await template.xlsx.readFile(templatePath)
  const source = template.getWorksheet('模板')
  const result = await createSupplierContractWorkbook(
    [record(), record({ sku: 'SKU-S-2' }), record({ sku: 'SKU-S-3' })],
    { templatePath, loadImage: async () => null },
  )
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  const sheet = workbook.getWorksheet('银供应商-银')
  const headers: string[] = []
  sheet?.getRow(3).eachCell({ includeEmpty: true }, (cell, column) => {
    if (sheet.getColumn(column).hidden) return
    const header = String(cell.value ?? '').trim()
    if (header) headers.push(header)
  })
  assert.deepEqual(headers, [
    '序号',
    '采购单号',
    'SKU',
    '图片',
    '规格',
    '数量',
    '工费',
    '银价',
    '石头重量',
    '单个银重',
    '总银重',
    '样品费',
    '版费',
    '合计',
    '类型',
    '跟单',
    '供应商备注汇总',
  ])
  assert.equal(headers.includes('下单时间'), false)
  assert.equal(headers.includes('最晚交期'), false)
  assert.equal(headers.includes('供应商'), false)
  assert.equal(sheet?.columnCount, 19)
  assert.equal(sheet?.getCell('R3').value, null)
  assert.equal(sheet?.getColumn('R').hidden, false)
  assert.equal(sheet?.getCell('S3').value, '匹配码')
  assert.equal(sheet?.getColumn('S').hidden, true)
  assert.equal(sheet?.pageSetup.printArea, 'A1:Q7')
  assert.equal(sheet?.getColumn('C').width, source?.getColumn('C').width)
  assert.equal(sheet?.getColumn('D').width, source?.getColumn('D').width)
  assert.equal(sheet?.getColumn('E').width, source?.getColumn('E').width)
  assert.ok((sheet?.getColumn('C').width ?? 0) > 13)
  assert.ok((sheet?.getColumn('D').width ?? 0) > 40)
  assert.ok((sheet?.getColumn('E').width ?? 0) > 40)
  assert.equal(sheet?.getRow(1).height, 40)
  assert.equal(sheet?.getRow(2).height, 66)
  assert.equal(sheet?.getRow(3).height, 69)
  assert.equal(sheet?.getRow(4).height, 208)
  assert.equal(sheet?.getRow(5).height, 208)
  assert.equal(sheet?.getRow(6).height, 208)
  assert.equal(source?.getRow(2).height, 66)
  assert.equal(source?.getRow(4).height, 208)
})

function cellTextAt(worksheet: ExcelJS.Worksheet | undefined, expected: string) {
  if (!worksheet) return ''
  for (let row = 1; row <= worksheet.rowCount; row += 1) {
    const values = worksheet.getRow(row).values
    if (Array.isArray(values) && values.some((value) => String(value ?? '').includes(expected))) return expected
  }
  return ''
}
