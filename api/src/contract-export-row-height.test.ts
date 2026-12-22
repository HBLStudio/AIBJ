import assert from 'node:assert/strict'
import test from 'node:test'
import ExcelJS from 'exceljs'
import { createSupplierContractWorkbook, type ContractExportRecord } from './contract-export-workbook.js'
import { createPurchaseWorkbook, type PurchaseExportRecord } from './purchase-export-workbook.js'
import { fitContractExportDataRow } from './contract-export-row-height.js'
import { findTotalRowNumber, headerColumns, templateLayout } from './contract-export-template.js'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8JkAAAAASUVORK5CYII=', 'base64')
const loadImage = async () => ({ buffer: png, contentType: 'image/png' })
const lines = (count: number) => Array.from({ length: count }, (_, i) => `第${i + 1}项配件要求`).join('\n')

test('long product text stays whole in a merged item block, including other columns and formulas', async () => {
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('整款布局')
  sheet.columns = [{ width: 10 }, { width: 22 }, { width: 20 }, { width: 30 }, { width: 12 }, { width: 16 }]
  const requirements = lines(55)
  const notes = lines(35)
  sheet.getRow(2).values = [1, 'SKU-001', requirements, notes, 2, { formula: 'E2*10', result: 20 }]
  sheet.getRow(3).values = [2, 'SKU-002', '短要求', '', 3, { formula: 'E3*10', result: 30 }]
  const physicalRows = fitContractExportDataRow(sheet, 2)
  assert.ok(physicalRows > 1)
  assert.equal(sheet.getCell('C2').value, requirements, 'the whole production requirement must remain in the master cell')
  assert.equal(sheet.getCell('D2').value, notes)
  for (let column = 1; column <= 6; column += 1) {
    assert.equal(sheet.getCell(physicalRows + 1, column).master.address, sheet.getCell(2, column).address)
  }
  const loaded = new ExcelJS.Workbook()
  await loaded.xlsx.load(await workbook.xlsx.writeBuffer())
  const saved = loaded.worksheets[0]!
  assert.equal(saved.getCell(2 + physicalRows, 2).value, 'SKU-002')
  assert.equal(saved.getCell('C2').value, requirements)
  assert.deepEqual(saved.getCell('F2').value, { formula: 'E2*10', result: 20 })
  assert.equal(saved.getCell(physicalRows + 1, 2).master.address, 'B2')
  for (const column of [5, 6]) {
    const stored = Array.from({ length: physicalRows }, (_, offset) => saved.getCell(2 + offset, column).model)
      .filter(cell => cell.type !== ExcelJS.ValueType.Merge && cell.type !== ExcelJS.ValueType.Null)
    assert.equal(stored.length, 1, 'merged quantity and amount must be stored exactly once')
  }
})

function contract(overrides: Partial<ContractExportRecord> = {}): ContractExportRecord {
  return {
    material: 'S925', supplier: '银供应商', sku: 'SKU-001', productionRequirements: '抛光',
    quantity: 100, laborFee: 12.5, versionFee: 0, orderType: '大货', handler: '跟单员', quoteNotes: '',
    cadImages: [], supplierRemarkImages: [], silverPrice: '', stoneWeight: '', singleSilverWeight: '',
    totalSilverWeight: '', ...overrides,
  }
}

function purchase(overrides: Partial<PurchaseExportRecord> = {}): PurchaseExportRecord {
  return {
    material: 'S925', supplier: '易发配件', followerSku: 'SKU-001', followerRequirements: '抛光',
    quantity: 100, silverPrice: '', laborFee: 12.5, handler: '跟单员', quoteNotes: '', cadImages: [],
    goldWeight: 1.5, totalGoldWeight: 150, fineness: '', goldPrice: '', chainLossToGold: '',
    supplementFee: '', singleTotalPrice: 1250, ...overrides,
  }
}

test('supplier contract grows each row for specifications and notes before positioning images', async () => {
  const requirements = lines(17)
  const result = await createSupplierContractWorkbook([
    contract({ productionRequirements: requirements, cadImages: [{ fileToken: 'test', name: 'test.png' }] }),
    contract({ sku: 'SKU-002', quoteNotes: Array.from({ length: 18 }, (_, i) => `备注${i + 1}`).join('\n') }),
    contract({ sku: 'SKU-003' }),
  ], { loadImage })
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  const sheet = workbook.worksheets[0]!
  assert.ok(sheet.getRow(4).height! >= 17 * 17.25 + 4, 'specifications must fit every explicit line')
  assert.ok(sheet.getRow(5).height! >= 18 * 17.25 + 4, 'notes must also determine row height')
  assert.equal(sheet.getRow(6).height, 208, 'short rows keep the template minimum')
  assert.equal(sheet.getCell('E4').value, requirements)
  assert.equal(sheet.getCell('E4').alignment.wrapText, true)
  assert.equal(sheet.getCell('Q5').alignment.wrapText, true)
  assert.equal(sheet.getCell('E4').font.size, 12)
  assert.deepEqual(sheet.getCell('F7').value, { formula: 'SUM(F4:F6)' })
  const image = sheet.getImages()[0]!
  assert.equal(image.range.br!.nativeRow, 3)
  assert.ok(image.range.br!.nativeRowOff > Math.round(208 * 4 / 3) * 9525 * 0.9, 'image uses the enlarged row')
})

for (const kind of ['易发配件', '金货'] as const) {
  test(`purchase ${kind} grows rows for automatic CJK wrapping and preserves short rows`, async () => {
    const requirements = '红色石榴石配黑色钻石配件材质不锈钢加上红石榴石'.repeat(13)
    const base = kind === '金货' ? { material: '18K', supplier: '其他供应商' } : {}
    const result = await createPurchaseWorkbook([
      purchase({ ...base, followerRequirements: requirements }),
      purchase({ ...base, followerSku: 'SKU-002' }),
    ], { loadImage })
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(result.buffer as never)
    const sheet = workbook.getWorksheet(kind)!
    const first = kind === '金货' ? 3 : 4
    assert.ok(sheet.getRow(first).height! > 326, 'automatic wraps must grow beyond the template')
    assert.equal(sheet.getRow(first + 1).height, 326, 'duplicated short rows retain template height')
    assert.equal(sheet.getCell(first, 5).value, requirements)
    assert.equal(sheet.getCell(first, 5).alignment.wrapText, true)
    assert.equal(sheet.getCell(first, 5).font.size, 16)
    assert.equal(sheet.getCell(first, 4).value, 'SKU-001')
    assert.equal(sheet.getCell(first + 1, 4).value, 'SKU-002')
    const quantityColumn = kind === '金货' ? 'F' : 'G'
    assert.deepEqual(sheet.getCell(`${quantityColumn}${first + 2}`).value, { formula: `SUM(${quantityColumn}${first}:${quantityColumn}${first + 1})` })
  })
}

test('height estimation accounts for column width, font size, CRLF and blank lines', () => {
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('test')
  sheet.getColumn(1).width = 20
  sheet.getColumn(2).width = 45
  for (const [rowNumber, column, text, size] of [
    [1, 1, '中英文 Mixed text with several words '.repeat(4), 12],
    [2, 2, '中英文 Mixed text with several words '.repeat(4), 12],
    [3, 1, '中英文 Mixed text with several words '.repeat(4), 16],
    [4, 1, '第一行\r\n\r\n第四行\n', 12],
  ] as const) {
    sheet.getCell(rowNumber, column).value = text
    sheet.getCell(rowNumber, column).font = { size }
    fitContractExportDataRow(sheet, rowNumber)
  }
  assert.ok(sheet.getRow(1).height! > sheet.getRow(2).height!)
  assert.ok(sheet.getRow(3).height! > sheet.getRow(1).height!)
  assert.equal(sheet.getRow(4).height, 4 * 17.25 + 4)
  assert.equal(sheet.getCell('A4').value, '第一行\r\n\r\n第四行\n')
  sheet.getRow(5).height = 208
  assert.equal(fitContractExportDataRow(sheet, 5), 1)
  assert.equal(sheet.getRow(5).height, 208)
})

test('gold requirements that fit within one 409.5pt Excel row do not create unnecessary continuation rows', async () => {
  const requirements = [
    '材质：PT950铂金',
    '石头：圆形培育钻1.5mm/36p',
    '戒指尺码：欧码50号',
    '戒指内圈3点钟方向刻成色字印：PT950',
    '戒指内圈4点钟方向刻客户V 字印（文件名：V logo）',
    '戒指内圈9点钟方向刻A ❤ 05.05.2027（文件名：A05）',
    '1.成品戒壁宽度和厚度不能超过正负0.15mm',
    '2.成品戒指尺寸根据欧码，不能超过正负0.5码数',
    'GKR150-P-50-A05-PY-PT改做整圈小石头',
    '我们提供CAD文件',
    '需要做英文成品证书，测2项（材质和石头）',
  ].join('\n')
  const result = await createPurchaseWorkbook([
    purchase({ material: '18K', supplier: '其他供应商', followerSku: 'GOLD-FIT-1', followerRequirements: requirements }),
    purchase({ material: '18K', supplier: '其他供应商', followerSku: 'GOLD-FIT-2', followerRequirements: '短要求' }),
  ], { loadImage })
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  const sheet = workbook.getWorksheet('金货')!
  assert.equal(sheet.getCell('D3').value, 'GOLD-FIT-1')
  assert.equal(sheet.getCell('D4').value, 'GOLD-FIT-2', 'second item must follow immediately with no extra continuation row')
  assert.equal(sheet.getCell('E3').isMerged, false)
  assert.ok(sheet.getRow(3).height! <= 409.5)
  assert.equal(sheet.getCell('E5').value, '合计：')
})

for (const kind of ['供应商合同', '易发配件', '金货'] as const) {
  test(`${kind} continues oversized text without losing content, duplicating amounts or shifting later images`, async () => {
    const requirements = `${lines(55)}\r\n最后一行保留`
    const images = [{ fileToken: 'test', name: 'test.png' }]
    const result = kind === '供应商合同'
      ? await createSupplierContractWorkbook([
        contract({ productionRequirements: requirements, cadImages: images, sampleFee: 40 }),
        contract({ sku: 'SKU-002', cadImages: images }),
        contract({ sku: 'SKU-003', productionRequirements: requirements, cadImages: images, sampleFee: 40 }),
      ], { loadImage })
      : await createPurchaseWorkbook([
        purchase({ material: kind === '金货' ? '18K' : 'S925', supplier: kind === '金货' ? '其他供应商' : '易发配件', followerRequirements: requirements, cadImages: images }),
        purchase({ material: kind === '金货' ? '18K' : 'S925', supplier: kind === '金货' ? '其他供应商' : '易发配件', followerSku: 'SKU-002', cadImages: images }),
        purchase({ material: kind === '金货' ? '18K' : 'S925', supplier: kind === '金货' ? '其他供应商' : '易发配件', followerSku: 'SKU-003', followerRequirements: requirements, cadImages: images }),
      ], { loadImage })
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(result.buffer as never)
    const sheet = workbook.worksheets[0]!
    const layout = templateLayout(sheet)
    const columns = headerColumns(sheet, layout.headerRow)
    const skuColumn = columns.get('SKU')!
    const textColumn = columns.get(kind === '供应商合同' ? '规格' : '生产要求')!
    const quantityColumn = columns.get('数量')!
    const starts: number[] = []
    sheet.eachRow((row) => { if (!row.getCell(skuColumn).isMerged || row.getCell(skuColumn).master.row === row.number) {
      if (String(row.getCell(skuColumn).value).startsWith('SKU-')) starts.push(row.number)
    } })
    assert.equal(starts.length, 3)
    const totalRow = findTotalRowNumber(sheet, layout.dataRow, sheet.rowCount)
    for (const index of [0, 2]) {
      const end = starts[index + 1] ?? totalRow
      assert.ok(end - starts[index]! > 1, 'long text needs physical continuation rows')
      assert.equal(sheet.getCell(starts[index]!, textColumn).value, requirements.replace(/\r\n/g, '\n'))
      for (let rowNumber = starts[index]!; rowNumber < end; rowNumber += 1) {
        const row = sheet.getRow(rowNumber)
        assert.ok(row.height! <= 409.5, 'every row must fit the Excel height limit')
        assert.equal(row.getCell(textColumn).alignment.wrapText, true)
        for (let column = 1; column <= sheet.columnCount; column += 1) {
          if (column === sheet.columnCount - 1) {
            assert.equal(row.getCell(column).isMerged, false, 'blank spacer column before match code must stay unmerged')
            assert.equal(row.getCell(column).value, null, 'blank spacer column before match code must stay empty')
            continue
          }
          assert.equal(row.getCell(column).master.row, starts[index], 'all item columns must belong to the same merged block without a blank gap')
        }
      }
    }
    assert.deepEqual(starts.map((rowNumber) => sheet.getCell(rowNumber, skuColumn).value), ['SKU-001', 'SKU-002', 'SKU-003'])
    assert.deepEqual(sheet.getImages().map((item) => item.range.tl.nativeRow + 1), starts)
    assert.ok(sheet.getImages()[0]!.range.br!.nativeRow > starts[0]! - 1, 'image must use the full merged height')
    const firstAddress = sheet.getCell(layout.dataRow, quantityColumn).address
    const lastAddress = sheet.getCell(totalRow - 1, quantityColumn).address
    assert.deepEqual(sheet.getCell(totalRow, quantityColumn).value, { formula: `SUM(${firstAddress}:${lastAddress})` })
    let quantity = 0
    for (const rowNumber of starts) quantity += Number(sheet.getCell(rowNumber, quantityColumn).value ?? 0)
    assert.equal(quantity, 300)
    if (kind === '供应商合同') {
      assert.equal(sheet.getCell(totalRow, 2).master.address, `A${totalRow}`, 'the merged total label must follow inserted rows')
      for (const rowNumber of starts) {
        assert.deepEqual(sheet.getCell(`N${rowNumber}`).value, {
          formula: `F${rowNumber}*G${rowNumber}+N(L${rowNumber})+M${rowNumber}`, result: rowNumber === starts[1] ? 1250 : 1290,
        })
      }
      assert.deepEqual(sheet.getCell(`N${totalRow}`).value, { formula: `SUM(N4:N${totalRow - 1})`, result: 3830 })
    }
    if (kind === '金货') {
      for (const [header, expected] of [['总金重（g）', 450], ['单款总价', 3750]] as const) {
        const column = columns.get(header)!
        let sum = 0
        for (const rowNumber of starts) sum += Number(sheet.getCell(rowNumber, column).value ?? 0)
        assert.equal(sum, expected, 'continuation rows must not duplicate gold weights or prices')
        assert.deepEqual(sheet.getCell(totalRow, column).value, { formula: `SUM(${sheet.getCell(layout.dataRow, column).address}:${sheet.getCell(totalRow - 1, column).address})` })
      }
    }
    assert.ok(sheet.pageSetup.printArea?.endsWith(String(sheet.rowCount)))
  })
}
