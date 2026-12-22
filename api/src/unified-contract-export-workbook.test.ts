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
    [supplierRecord({ laborFee: 12.345, quantity: 100, sampleFee: 40, versionFee: 1.23 })],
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
  assert.equal(supplier.getCell('L3').value, '样品费')
  assert.equal(supplier.getCell('M3').value, '版费')
  assert.equal(supplier.getCell('N3').value, '合计')
  assert.equal(supplier.getCell('L4').value, 40)
  assert.equal(supplier.getCell('M4').value, 1.23)
  assert.deepEqual(supplier.getCell('N4').value, { formula: 'F4*G4+N(L4)+M4', result: 1275.73 })
  assert.deepEqual(supplier.getCell('N5').value, { formula: 'SUM(N4:N4)', result: 1275.73 })
  assert.doesNotMatch(supplier.getCell('N4').numFmt, /0\.000/)
  assert.equal(workbook.getWorksheet('金货')!.getCell('O3').value, 123.45)
})

test('mixed export produces one supplier-contract workbook with separate sheets', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aXcAAAAASUVORK5CYII=', 'base64')
  const result = await createUnifiedSupplierContractWorkbook(
    [supplierRecord({ matchCode: 'HT202612030001', cadImages: [{ fileToken: 'supplier-image', kind: 'cad' }] })],
    [
      purchaseRecord({ matchCode: 'HT202612030002', cadImages: [{ fileToken: 'purchase-image', kind: 'cad' }] }),
      purchaseRecord({
        matchCode: 'HT202612030003',
        material: '18K',
        supplier: '金货供应商',
        followerSku: 'GOLD-SKU',
        cadImages: [{ fileToken: 'gold-image', kind: 'cad' }],
      }),
    ],
    {
      exportedAt: new Date('2026-11-06T00:00:00.000Z'),
      loadImage: async () => ({ buffer: png, contentType: 'image/png' }),
    },
  )
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  assert.match(result.fileName, /^供应商合同_\d{14}\.xlsx$/)
  assert.deepEqual(workbook.worksheets.map((sheet) => sheet.name), ['普通供应商-银', '易发配件', '金货'])
  const supplierSheet = workbook.getWorksheet('普通供应商-银')!
  const accessorySheet = workbook.getWorksheet('易发配件')!
  const goldSheet = workbook.getWorksheet('金货')!
  assert.equal(supplierSheet.getCell('C4').value, 'SUPPLIER-SKU')
  assert.equal(supplierSheet.getCell('R3').value, null)
  assert.equal(supplierSheet.getColumn('R').hidden, false)
  assert.equal(supplierSheet.getCell('S3').value, '匹配码')
  assert.equal(supplierSheet.getCell('S4').value, 'HT202612030001')
  assert.equal(supplierSheet.getColumn('S').hidden, true)
  assert.equal(supplierSheet.pageSetup.printArea, 'A1:Q5')
  assert.equal(accessorySheet.getCell('D4').value, 'PURCHASE-SKU')
  assert.equal(accessorySheet.getCell('H3').value, '工费')
  assert.equal(accessorySheet.getCell('I3').value, '样品费')
  assert.equal(accessorySheet.getCell('J3').value, '跟单员')
  assert.equal(accessorySheet.getCell('L3').value, null)
  assert.equal(accessorySheet.getColumn('L').hidden, false)
  assert.equal(accessorySheet.getCell('M3').value, '匹配码')
  assert.equal(accessorySheet.getCell('M4').value, 'HT202612030002')
  assert.equal(accessorySheet.getColumn('M').hidden, true)
  assert.equal(accessorySheet.pageSetup.printArea, 'A1:K5')
  assert.equal(goldSheet.getCell('D3').value, 'GOLD-SKU')
  assert.equal(goldSheet.getCell('K2').value, '工费')
  assert.equal(goldSheet.getCell('L2').value, '样品费')
  assert.equal(goldSheet.getCell('O2').value, '单款总价')
  assert.equal(goldSheet.getCell('P2').value, null)
  assert.equal(goldSheet.getColumn('P').hidden, false)
  assert.equal(goldSheet.getCell('Q2').value, '匹配码')
  assert.equal(goldSheet.getCell('Q3').value, 'HT202612030003')
  assert.equal(goldSheet.getColumn('Q').hidden, true)
  assert.match(goldSheet.pageSetup.printArea ?? '', /^A1:O\d+$/)
  assert.equal(supplierSheet.getImages().length, 1)
  assert.equal(accessorySheet.getImages().length, 1)
  assert.equal(goldSheet.getImages().length, 1)
})

test('mixed export preserves vertical merges, yellow fills, borders, formulas and images on continuation rows', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aXcAAAAASUVORK5CYII=', 'base64')
  const longRequirements = Array.from({ length: 30 }, (_, index) => `第${index + 1}条超长生产要求：材质14K黄，戒壁1.6mm，严格按CAD制作`).join('\n')
  const result = await createUnifiedSupplierContractWorkbook(
    [
      supplierRecord({ sku: 'SUP-001', productionRequirements: longRequirements, quantity: 2, cadImages: [{ fileToken: 's1', kind: 'cad' }] }),
      supplierRecord({ sku: 'SUP-002', productionRequirements: '短要求', quantity: 3, cadImages: [{ fileToken: 's2', kind: 'cad' }] }),
    ],
    [
      purchaseRecord({
        material: '14K',
        supplier: '金货供应商',
        followerSku: 'GOLD-001',
        followerRequirements: longRequirements,
        quantity: 1,
        goldWeight: 2,
        totalGoldWeight: 2,
        fineness: '14K',
        goldPrice: 400,
        chainLossToGold: 0.65,
        supplementFee: 0,
        singleTotalPrice: 1000,
        cadImages: [{ fileToken: 'g1', kind: 'cad' }],
      }),
      purchaseRecord({
        material: '14K',
        supplier: '金货供应商',
        followerSku: 'GOLD-002',
        followerRequirements: longRequirements,
        quantity: 2,
        goldWeight: 3,
        totalGoldWeight: 6,
        fineness: '14K',
        goldPrice: 400,
        chainLossToGold: 0.65,
        supplementFee: 0,
        singleTotalPrice: 2000,
        cadImages: [{ fileToken: 'g2', kind: 'cad' }],
      }),
    ],
    {
      exportedAt: new Date('2026-11-26T08:00:00.000Z'),
      loadImage: async () => ({ buffer: png, contentType: 'image/png' }),
    },
  )
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)

  const supplierSheet = workbook.getWorksheet('普通供应商-银')!
  assert.ok(supplierSheet.model.merges.includes('A1:Q1'), 'supplier title merge must survive workbook merge')
  assert.ok(supplierSheet.model.merges.includes('A2:Q2'), 'supplier info merge must survive workbook merge')
  const supSecondStart = (() => {
    for (let r = 5; r <= supplierSheet.rowCount; r += 1) {
      if (supplierSheet.getCell(r, 3).value === 'SUP-002' && supplierSheet.getCell(r, 3).master.row === r) return r
    }
    return -1
  })()
  assert.ok(supSecondStart > 5, 'long supplier item should span multiple merged physical rows')
  for (let r = 4; r < supSecondStart; r += 1) {
    for (let col = 1; col <= supplierSheet.columnCount; col += 1) {
      if (col === supplierSheet.columnCount - 1) {
        assert.equal(supplierSheet.getCell(r, col).isMerged, false, `supplier spacer row ${r} col ${col} must stay unmerged`)
        continue
      }
      assert.equal(supplierSheet.getCell(r, col).master.row, 4, `supplier row ${r} col ${col} must stay merged with row 4`)
    }
  }
  const supTotalRow = supSecondStart + 1
  assert.equal(supplierSheet.getCell(supTotalRow, 2).master.address, `A${supTotalRow}`, 'supplier total merge must survive workbook merge')

  const goldSheet = workbook.getWorksheet('金货')!
  assert.ok(goldSheet.model.merges.includes('A1:O1'), 'gold header merge must survive workbook merge')
  const goldStarts: number[] = []
  for (let r = 3; r <= goldSheet.rowCount; r += 1) {
    const cell = goldSheet.getCell(r, 4)
    if (String(cell.value ?? '').startsWith('GOLD-') && (!cell.isMerged || cell.master.row === r)) {
      goldStarts.push(r)
    }
  }
  assert.equal(goldStarts.length, 2)
  const goldTotalRow = (() => {
    for (let r = 3; r <= goldSheet.rowCount; r += 1) {
      if (goldSheet.getCell(r, 5).value === '合计：') return r
    }
    return -1
  })()
  assert.ok(goldTotalRow > goldStarts[1]! + 1, 'second gold item continuation rows must sit before total row')

  for (const [index, startRow] of goldStarts.entries()) {
    const endRow = goldStarts[index + 1] ?? goldTotalRow
    assert.ok(endRow - startRow > 1, `gold item ${index + 1} must span merged continuation rows`)
    assert.equal(goldSheet.getCell(startRow, 5).value, longRequirements)
    for (let r = startRow; r < endRow; r += 1) {
      for (let col = 1; col <= goldSheet.columnCount; col += 1) {
        const cell = goldSheet.getCell(r, col)
        if (col === goldSheet.columnCount - 1) {
          assert.equal(cell.isMerged, false, `gold spacer row ${r} col ${col} must stay unmerged`)
          continue
        }
        assert.equal(cell.master.row, startRow, `gold row ${r} col ${col} must stay merged with row ${startRow}`)
      }
      for (const yellowCol of [3, 4, 5, 6]) {
        const fill = goldSheet.getCell(r, yellowCol).fill as ExcelJS.FillPattern | undefined
        assert.equal(fill?.fgColor?.argb, 'FFFFFF00', `gold continuation row ${r} col ${yellowCol} must keep yellow fill`)
      }
    }
    for (const col of [6, 8, 14]) {
      const stored = Array.from({ length: endRow - startRow }, (_, offset) => goldSheet.getCell(startRow + offset, col).model)
        .filter((cell) => cell.type !== ExcelJS.ValueType.Merge && cell.type !== ExcelJS.ValueType.Null)
      assert.equal(stored.length, 1, `gold item ${index + 1} col ${col} must store numeric value only once`)
    }
  }
  assert.deepEqual(goldSheet.getImages().map((image) => image.range.tl.nativeRow + 1), goldStarts)
  assert.deepEqual(goldSheet.getCell(goldTotalRow, 6).value, { formula: `SUM(F3:F${goldTotalRow - 1})` })
})
