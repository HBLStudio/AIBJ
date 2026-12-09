import assert from 'node:assert/strict'
import test from 'node:test'
import ExcelJS from 'exceljs'
import sharp from 'sharp'
import {
  createLaborListExportWorkbook, LaborListExportError, type LaborListExportRecord,
} from './labor-list-export-workbook.js'

const exportedAt = new Date('2026-11-11T01:02:03Z')
const png = () => sharp({ create: { width: 640, height: 320, channels: 3, background: '#008000' } }).png().toBuffer()
function record(patch: Partial<LaborListExportRecord> = {}): LaborListExportRecord {
  return {
    id: 'local-1', productionQuoteId: 'quote-1', businessId: '000123', feishuRecordId: 'rec1',
    legacyLaborId: '000045', legacyLaborUrl: null, isDirectDesignDevEntry: false,
    productionRecordId: null, relatedQuoteId: 'recQuote', relatedQuoteBusinessId: '000067',
    sku: '000008', quantity: '12.5', productionRequirements: '保持客户LOGO\n按图生产',
    image: null, material: '铜', style: '耳钉', supplierName: '供应商甲',
    supplierNotes: '第一行\n第二行', orderType: '大货', laborType: '原始工费',
    laborStatus: '审核通过', contractStatus: '已下发',
    quoter: { unionId: 'quoter', name: '报价员甲' }, salesperson: { unionId: 'sales', name: '业务员甲' },
    purchaser: null, finalAmount: 12.34, purchaseCost: 7.89, plateFee: 10, finalPlateFee: 6, sampleFee: 88.5,
    syncStatus: 'synced', createdAt: '2026-11-10T16:01:02Z',
    updatedAt: '2026-11-11 10:02:03+08', urgentAt: null, ...patch,
  }
}
async function read(buffer: Buffer) {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(buffer)
  return { workbook, sheet: workbook.worksheets[0]! }
}

test('full list export shows three-place final prices and keeps other money at two places', async () => {
  const result = await createLaborListExportWorkbook([
    record({ finalAmount: 12.345 }),
    record({ finalAmount: 0 }),
    record({ finalAmount: null }),
  ], { exportedAt, loadImage: async () => null })
  const { sheet } = await read(result.buffer)
  assert.deepEqual(['Q2', 'Q3', 'Q4'].map((address) => sheet.getCell(address).value), [12.345, 0, null])
  for (const address of ['Q2', 'Q3', 'Q4']) assert.equal(sheet.getCell(address).numFmt, '#,##0.000')
  for (const address of ['R2', 'S2', 'T2', 'U2']) assert.equal(sheet.getCell(address).numFmt, '#,##0.00')
})

test('real workbook roundtrip retains all 25 list fields, numeric values and Beijing seconds', async () => {
  const rows = [record(), record({
    id: 'local-2', businessId: null, feishuRecordId: null, quantity: '0', sku: '0',
    finalAmount: 0, purchaseCost: 0, plateFee: 0, finalPlateFee: 0, sampleFee: 0, syncStatus: 'pending',
    relatedQuoteBusinessId: '', supplierNotes: '0', contractStatus: null,
    createdAt: null, updatedAt: '',
  }), record({
    quantity: null, finalAmount: null, purchaseCost: null, plateFee: null, finalPlateFee: null, sampleFee: null,
    syncStatus: 'failed', contractStatus: '已变更',
  })]
  const result = await createLaborListExportWorkbook(rows, { exportedAt, loadImage: async () => null })
  assert.equal(result.count, 3)
  assert.equal(result.fileName, '工费全量列表_20261111_090203.xlsx')
  const { sheet } = await read(result.buffer)
  assert.deepEqual((sheet.getRow(1).values as ExcelJS.CellValue[]).slice(1), [
    '序号', '产品图', '材质·款式', 'SKU', '生产要求', '关联报价', '原工费单号',
    '供应商', '供应商备注', '下单数量', '订单类型', '工费类型', '流程状态',
    '关联进度', '业务员', '报价员', '核定工费', '采购成本', '客户版费',
    '供应商版费', '样品费', '创建时间', '更新时间', '单据编号', '同步状态',
  ])
  assert.equal(sheet.rowCount, 4)
  assert.equal(sheet.getCell('A2').value, 1)
  assert.equal(sheet.getCell('C2').value, '铜·耳钉')
  assert.equal(sheet.getCell('D2').value, '000008')
  assert.equal(sheet.getCell('F2').value, '000067')
  assert.equal(sheet.getCell('G2').value, '000045')
  assert.equal(sheet.getCell('H2').value, '供应商甲')
  assert.equal(sheet.getCell('E2').value, '保持客户LOGO\n按图生产')
  assert.equal(sheet.getCell('I2').value, '第一行\n第二行')
  assert.equal(sheet.getCell('J2').value, 12.5)
  assert.equal(sheet.getCell('K2').value, '大货')
  assert.equal(sheet.getCell('L2').value, '原始工费')
  assert.equal(sheet.getCell('M2').value, '审核通过')
  assert.equal(sheet.getCell('N2').value, '已下发供应商')
  assert.equal(sheet.getCell('O2').value, '业务员甲')
  assert.equal(sheet.getCell('P2').value, '报价员甲')
  for (const [address, value] of [['Q2', 12.34], ['R2', 7.89], ['S2', 10], ['T2', 6], ['U2', 88.5]] as const) {
    assert.equal(sheet.getCell(address).value, value)
    assert.equal(sheet.getCell(address).type, ExcelJS.ValueType.Number)
  }
  assert.equal((sheet.getCell('V2').value as Date).toISOString(), '2026-11-11T00:01:02.000Z')
  assert.equal((sheet.getCell('W2').value as Date).toISOString(), '2026-11-11T10:02:03.000Z')
  assert.equal(sheet.getCell('V2').numFmt, 'yyyy-mm-dd hh:mm:ss')
  assert.equal(sheet.getCell('X2').value, '000123')
  for (const address of ['D2', 'F2', 'G2', 'X2']) assert.equal(sheet.getCell(address).numFmt, '@')
  for (const address of ['J3', 'Q3', 'R3', 'S3', 'T3', 'U3']) assert.equal(sheet.getCell(address).value, 0)
  for (const address of ['F3', 'V3', 'W3', 'J4', 'Q4', 'R4', 'S4', 'T4', 'U4']) assert.equal(sheet.getCell(address).value, null)
  assert.equal(sheet.getCell('I3').value, '0')
  assert.equal(sheet.getCell('X3').value, 'local-2')
  assert.equal(sheet.getCell('N3').value, '未下发供应商')
  assert.equal(sheet.getCell('N4').value, '合同已变更')
  assert.deepEqual(['Y2', 'Y3', 'Y4'].map((address) => sheet.getCell(address).value), ['已同步', '待同步', '同步失败'])
  assert.deepEqual(sheet.autoFilter, 'A1:Y4')
  assert.equal(sheet.views[0]?.state, 'frozen')
  assert.equal(sheet.views[0]?.xSplit, 1)
  assert.equal(sheet.views[0]?.ySplit, 1)
  assert.ok(sheet.getRow(1).font.size! >= 11)
  assert.ok(sheet.getColumn('S').width! >= 12)
})

test('long text wraps without modifying content, and formula-like text stays literal', async () => {
  const text = Array.from({ length: 12 }, (_, i) => `第${i + 1}条生产要求：完整保留客户说明`).join('\n')
  const result = await createLaborListExportWorkbook([record({ productionRequirements: text, sku: '=1+1' })], {
    exportedAt, loadImage: async () => null,
  })
  const { sheet } = await read(result.buffer)
  assert.equal(sheet.getCell('E2').value, text)
  assert.equal(sheet.getCell('E2').alignment.wrapText, true)
  assert.ok(sheet.getRow(2).height! >= 12 * 15)
  assert.equal(sheet.getCell('D2').value, '=1+1')
  assert.equal(sheet.getCell('D2').type, ExcelJS.ValueType.String)
})

test('pictures stay on their own rows; full context keys reuse media and loader calls', async () => {
  const buffer = await png()
  const calls: number[] = []
  const records = [record({ image: 'url?extra=a' }), record({ image: null }),
    record({ image: 'url?extra=a' }), record({ image: 'url?extra=b' })]
  const result = await createLaborListExportWorkbook(records, {
    exportedAt, imageKey: (row) => row.image ?? '',
    loadImage: async (row, index) => { calls.push(index); return row.image ? { buffer } : null },
  })
  const { workbook, sheet } = await read(result.buffer)
  assert.deepEqual(calls.sort(), [0, 1, 3])
  const pictures = sheet.getImages()
  assert.deepEqual(pictures.map((p) => [p.range.tl.nativeCol, p.range.tl.nativeRow]), [[1, 1], [1, 3], [1, 4]])
  assert.equal(pictures[0]!.imageId, pictures[1]!.imageId)
  const embedded = workbook.getImage(Number(pictures[0]!.imageId))
  assert.ok(embedded.buffer)
  const metadata = await sharp(Buffer.from(embedded.buffer!)).metadata()
  assert.equal(metadata.format, 'jpeg')
  assert.deepEqual([metadata.width, metadata.height], [320, 160])
  assert.ok(sheet.getRow(2).height! >= 128)
})

test('different contexts never share loading, and no key means no assumed loader cache', async () => {
  const red = await sharp({ create: { width: 5, height: 5, channels: 3, background: 'red' } }).png().toBuffer()
  const blue = await sharp({ create: { width: 5, height: 5, channels: 3, background: 'blue' } }).png().toBuffer()
  const rows = [record({ image: 'same-token' }), record({ image: 'same-token' })]
  for (const keyed of [false, true]) {
    let calls = 0
    const result = await createLaborListExportWorkbook(rows, {
      exportedAt, ...(keyed ? { imageKey: (_row: LaborListExportRecord, i: number) => `same-token+extra-${i}` } : {}),
      loadImage: async () => ({ buffer: ++calls === 1 ? red : blue }),
    })
    assert.equal(calls, 2)
    const { sheet } = await read(result.buffer)
    assert.notEqual(sheet.getImages()[0]!.imageId, sheet.getImages()[1]!.imageId)
  }
})

test('loading is bounded at eight and completes before embedding in record order', async () => {
  let active = 0, peak = 0
  const buffer = await png()
  const result = await createLaborListExportWorkbook(Array.from({ length: 20 }, () => record({ image: 'image' })), {
    exportedAt, loadImage: async (_row, index) => {
      active++; peak = Math.max(peak, active)
      await new Promise((resolve) => setTimeout(resolve, index % 2 ? 1 : 8))
      active--
      return { buffer }
    },
  })
  assert.equal(peak, 8)
  assert.equal(active, 0)
  assert.equal((await read(result.buffer)).sheet.getImages().length, 20)
})

test('an existing image may never silently disappear and failures identify the affected row', async () => {
  for (const loadImage of [
    async () => null,
    async () => { throw new Error('offline with private URL') },
    async () => ({ buffer: Buffer.alloc(0) }),
    async () => ({ buffer: Buffer.from('broken') }),
  ]) {
    await assert.rejects(createLaborListExportWorkbook([record({ image: 'exists' })], { exportedAt, loadImage }), (error: unknown) => {
      assert.ok(error instanceof LaborListExportError)
      assert.equal(error.code, 'image_failed')
      assert.equal(error.message, 'labor_list_export_image_unavailable')
      assert.ok(error.details.includes('第1条工费'))
      assert.equal(error.detail, error.details)
      assert.equal(error.recordIndex, 0)
      assert.ok(!error.message.includes('private URL'))
      return true
    })
  }
})

test('empty export has headers; byte limits and native Excel limits reject without truncation', async () => {
  const options = { exportedAt, loadImage: async () => null }
  const empty = await createLaborListExportWorkbook([], options)
  assert.equal((await read(empty.buffer)).sheet.rowCount, 1)
  const result = await createLaborListExportWorkbook([record()], options)
  await assert.rejects(createLaborListExportWorkbook([record()], { ...options, maxBytes: 100 }), { code: 'too_large' })
  await assert.rejects(createLaborListExportWorkbook([record()], { ...options, maxBytes: 100 }), {
    message: 'labor_list_export_too_large',
  })
  // The same result is allowed at the exact configured boundary.
  const exact = await createLaborListExportWorkbook([record()], { ...options, maxBytes: result.buffer.length })
  assert.equal(exact.count, 1)
  await assert.rejects(createLaborListExportWorkbook([record()], {
    ...options, maxBytes: result.buffer.length - 1,
  }), { message: 'labor_list_export_too_large' })
  await assert.rejects(createLaborListExportWorkbook(new Array(1_048_576), options), { code: 'too_large' })
  await assert.rejects(createLaborListExportWorkbook([record({ supplierNotes: '字'.repeat(32768) })], options), { code: 'too_large' })
  const maxText = '字'.repeat(32767)
  const maxTextResult = await createLaborListExportWorkbook([record({ supplierNotes: maxText })], options)
  assert.equal((await read(maxTextResult.buffer)).sheet.getCell('I2').value, maxText)
  await assert.rejects(createLaborListExportWorkbook([], { ...options, maxBytes: 120 * 1024 * 1024 + 1 }), { code: 'too_large' })
})

test('cached absence cannot hide an existing picture and loader failure drains in-flight work', async () => {
  await assert.rejects(createLaborListExportWorkbook([record(), record({ image: 'present' })], {
    exportedAt, imageKey: () => 'same', loadImage: async () => null,
  }), { message: 'labor_list_export_image_unavailable', recordIndex: 1 })
  let active = 0, calls = 0
  await assert.rejects(createLaborListExportWorkbook(Array.from({ length: 20 }, () => record({ image: 'present' })), {
    exportedAt,
    loadImage: async (_row, index) => {
      active++; calls++
      try {
        await new Promise((resolve) => setTimeout(resolve, index === 0 ? 1 : 8))
        if (index === 0) throw new Error('unavailable')
        return { buffer: await png() }
      } finally { active-- }
    },
  }), { message: 'labor_list_export_image_unavailable' })
  assert.equal(active, 0)
  assert.equal(calls, 8)
})

test('BMP is embedded in the actual workbook and unknown sync status never exposes internal codes', async () => {
  const bmp = Buffer.alloc(58)
  bmp.write('BM'); bmp.writeUInt32LE(58, 2); bmp.writeUInt32LE(54, 10)
  bmp.writeUInt32LE(40, 14); bmp.writeInt32LE(1, 18); bmp.writeInt32LE(1, 22)
  bmp.writeUInt16LE(1, 26); bmp.writeUInt16LE(24, 28); bmp[56] = 255
  const result = await createLaborListExportWorkbook([record({ image: 'exists', syncStatus: 'internal_unknown' })], {
    exportedAt, loadImage: async () => ({ buffer: bmp, contentType: 'image/bmp' }),
  })
  const { workbook, sheet } = await read(result.buffer)
  assert.equal(sheet.getCell('Y2').value, '未知')
  const image = workbook.getImage(Number(sheet.getImages()[0]!.imageId))
  const pixels = await sharp(Buffer.from(image.buffer!)).ensureAlpha().raw().toBuffer()
  assert.ok(pixels[0]! >= 245 && pixels[1]! <= 10 && pixels[2]! <= 10 && pixels[3] === 255)
})

test('naive Beijing timestamps, offsets and missing values preserve list meanings', async () => {
  const result = await createLaborListExportWorkbook([
    record({ createdAt: '2026-11-11 12:34:56.123456', updatedAt: '2026-11-11T04:34:56.123Z', contractStatus: '已撤回' }),
    record({ createdAt: '2026-11-11T12:34:56+0800', contractStatus: '已下发供应商' }),
  ], { exportedAt, loadImage: async () => null })
  const { sheet } = await read(result.buffer)
  for (const address of ['V2', 'W2', 'V3']) {
    assert.equal((sheet.getCell(address).value as Date).toISOString().slice(0, 19), '2026-11-11T12:34:56')
  }
  assert.equal(sheet.getCell('N2').value, '撤回工费审核')
  assert.equal(sheet.getCell('N3').value, '已下发供应商')
  for (const patch of [{ createdAt: '不是日期' }, { finalAmount: Infinity }]) {
    await assert.rejects(createLaborListExportWorkbook([record(patch)], {
      exportedAt, loadImage: async () => null,
    }), { code: 'invalid_data' })
  }
})

test('only plain decimal quantity strings become numbers; approximate and range text remains verbatim', async () => {
  const quantities = ['约10件', '10-20', '10以内', '1e3', '0x10', ' 约10件 ', '1,000', '0', '0010', '12.50', '.5', '', null]
  const result = await createLaborListExportWorkbook(quantities.map((quantity) => record({ quantity })), {
    exportedAt, loadImage: async () => null,
  })
  const { sheet } = await read(result.buffer)
  assert.deepEqual(quantities.map((_value, index) => sheet.getCell(`J${index + 2}`).value), [
    '约10件', '10-20', '10以内', '1e3', '0x10', ' 约10件 ', '1,000', 0, 10, 12.5, 0.5, null, null,
  ])
})

test('text taller than Excel row height stays complete after real write and reload', async () => {
  const text = Array.from({ length: 200 }, (_, i) => `第${i + 1}行：客户要求完整保留，不截断原文。`).join('\n')
  const result = await createLaborListExportWorkbook([record({ productionRequirements: text, supplierNotes: text })], {
    exportedAt, loadImage: async () => null,
  })
  const { sheet } = await read(result.buffer)
  assert.equal(sheet.getCell('E2').value, text)
  assert.equal(sheet.getCell('I2').value, text)
  assert.equal(sheet.getCell('E2').alignment.wrapText, true)
  assert.equal(sheet.getRow(2).height, 409)
})
