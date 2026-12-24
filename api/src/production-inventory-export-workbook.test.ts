import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import ExcelJS from 'exceljs'
import sharp from 'sharp'
import { createProductionInventoryWorkbook } from './production-inventory-export-workbook.js'

const attachment = (fileToken: string) => ({ fileToken, name: `${fileToken}.png` })
const image = () => sharp({ create: { width: 1200, height: 600, channels: 4, background: '#288760' } }).png().toBuffer()

test('inventory export embeds every product, CAD and LOGO image separately in its own column', async () => {
  const buffer = await image()
  const result = await createProductionInventoryWorkbook([
    { businessRequirements: '业务要求甲\n第二行', orderQuantity: 30, sku: '0000123', requirements: '生产要求甲', supplier: '供应商甲', salesperson: '业务甲', purchaser: '采购甲', productImages: ['product-1', 'product-2', 'product-3'].map(attachment), cadImages: ['cad-1', 'cad-2'].map(attachment), logoImages: ['logo-1', 'logo-2'].map(attachment) },
    { sku: '=SKU()', requirements: '生产要求乙', supplier: '', salesperson: '', purchaser: '' },
  ], new Date('2026-10-27T16:30:00Z'), { loadAttachment: async () => buffer })
  assert.equal(result.fileName, '库存SKU_20261028.xlsx')
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  const sheet = workbook.worksheets[0]!
  assert.equal(sheet.columnCount, 83)
  assert.equal(sheet.rowCount, 3)
  assert.equal(sheet.getCell('A1').value, '产品图')
  assert.equal(sheet.getCell('B1').value, '业务生产要求')
  assert.equal(sheet.getCell('B2').value, '业务要求甲\n第二行')
  assert.equal(sheet.getCell('B3').value, null)
  assert.equal(sheet.getCell('B2').alignment.wrapText, true)
  assert.equal(sheet.getCell('C1').value, '业务备注')
  assert.equal(sheet.getCell('C2').value, null)
  assert.equal(sheet.getCell('D1').value, '下单数量')
  assert.equal(sheet.getCell('D2').value, 30)
  assert.equal(sheet.getCell('D3').value, null)
  assert.equal(sheet.getColumn('D').width, 14)
  assert.equal(sheet.getCell('E1').value, 'CAD图')
  assert.equal(sheet.getCell('F1').value, 'LOGO图')
  assert.equal(sheet.getCell('G1').value, '*库存sku编号')
  assert.equal(sheet.getCell('H1').value, '*库存sku名称')
  assert.equal(sheet.getCell('CE1').value, '销售负责人')
  for (const [cell, value] of Object.entries({ G2: '0000123', H2: '生产要求甲', I2: '等待开发', W2: '默认仓库', AC2: '供应商甲', AH2: '业务甲', AI2: '采购甲', CE2: '业务甲', G3: '=SKU()', I3: '等待开发', W3: '默认仓库' })) {
    assert.equal(sheet.getCell(cell).value, value, cell)
  }
  assert.equal(sheet.getCell('G2').numFmt, '@')
  assert.deepEqual(sheet.getImages().map((picture) => [picture.range.tl.nativeCol, picture.range.tl.nativeRow]), [
    [0, 1], [0, 1], [0, 1], [4, 1], [4, 1], [5, 1], [5, 1],
  ])
  for (const picture of sheet.getImages()) {
    const media = workbook.getImage(picture.imageId as unknown as number)
    const metadata = await sharp(Buffer.from(media.buffer!)).metadata()
    assert.equal(metadata.width, 1200)
    assert.equal(metadata.height, 600)
  }
  assert.equal(sheet.getColumn('F').width, sheet.getColumn('E').width)
  assert.deepEqual(sheet.getCell('F1').style, sheet.getCell('E1').style)
  assert.deepEqual(sheet.getCell('F2').style, sheet.getCell('E2').style)
  for (const cell of ['J2', 'K2', 'N2', 'O2', 'BB2', 'BB3', 'AC3', 'AH3', 'AI3', 'CE3', 'A3', 'E2', 'E3', 'F2', 'F3']) assert.equal(sheet.getCell(cell).value, null, cell)
})

test('inventory export keeps nonconsecutive repeated-image references matched to their SKU rows', async () => {
  const images = new Map<string, Buffer>([
    ['first', await sharp({ create: { width: 120, height: 60, channels: 4, background: '#d02020' } }).png().toBuffer()],
    ['second', await sharp({ create: { width: 120, height: 60, channels: 4, background: '#2040d0' } }).png().toBuffer()],
    ['last', await sharp({ create: { width: 120, height: 60, channels: 4, background: '#20a060' } }).png().toBuffer()],
  ])
  const sequence = ['first', 'second', 'first', 'last', 'last']
  const result = await createProductionInventoryWorkbook(sequence.map((key, index) => ({
    sku: `SKU-${index + 1}`, requirements: '', supplier: '', salesperson: '', purchaser: '',
    productImages: [attachment(key)],
  })), new Date(), { loadAttachment: async (ref) => images.get(ref.fileToken) ?? null })
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  const rawHash = async (buffer: Buffer) => createHash('sha256').update(await sharp(buffer).ensureAlpha().raw().toBuffer()).digest('hex')
  const actualByRow = await Promise.all(workbook.worksheets[0]!.getImages().map(async (picture) => ({
    row: picture.range.tl.nativeRow,
    hash: await rawHash(Buffer.from(workbook.getImage(Number(picture.imageId)).buffer!)),
  })))
  const expected = await Promise.all(sequence.map((key) => rawHash(images.get(key)!)))
  const ordered = actualByRow.sort((a, b) => a.row - b.row)
  assert.deepEqual(ordered.map((entry) => entry.row), sequence.map((_, index) => index + 1))
  assert.deepEqual(ordered.map((entry) => entry.hash), expected)
  assert.deepEqual(sequence.map((_, index) => workbook.worksheets[0]!.getCell(`G${index + 2}`).value), sequence.map((_, index) => `SKU-${index + 1}`))
  assert.equal(workbook.model.media?.length, 3)
})

test('inventory export writes zero and decimal order quantities as numbers and leaves cleared values blank', async () => {
  const result = await createProductionInventoryWorkbook([0, 12.5, null, undefined].map((orderQuantity) => ({
    orderQuantity, sku: '数量验收', requirements: '', supplier: '', salesperson: '', purchaser: '',
  })))
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer)
  const sheet = workbook.worksheets[0]!
  assert.deepEqual([2, 3, 4, 5].map((row) => sheet.getCell(row, 4).value), [0, 12.5, null, null])
})

test('inventory export keeps many independent images within their own cell and row', async () => {
  const buffer = await image()
  const result = await createProductionInventoryWorkbook([
    { sku: '001', requirements: '', supplier: '', salesperson: '', purchaser: '', productImages: Array.from({ length: 18 }, (_, index) => attachment(`product-${index}`)), logoImages: Array.from({ length: 10 }, (_, index) => attachment(`logo-${index}`)), cadImages: Array.from({ length: 6 }, (_, index) => attachment(`cad-${index}`)) },
    { sku: '002', requirements: '', supplier: '', salesperson: '', purchaser: '', cadImages: [attachment('next-row')] },
  ], undefined, { loadAttachment: async () => buffer })
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer)
  const sheet = workbook.worksheets[0]!
  assert.equal(sheet.getRow(2).height, 409)
  assert.equal(sheet.getImages().length, 35)
  assert.deepEqual(sheet.getImages().filter((picture) => picture.range.tl.nativeCol === 5).map((picture) => picture.range.tl.nativeRow), Array(10).fill(1))
  const positions = new Set<string>()
  for (const picture of sheet.getImages()) {
    const { tl, ext } = picture.range
    const left = tl.nativeColOff / 9525
    const top = tl.nativeRowOff / 9525
    const rowHeight = (sheet.getRow(tl.nativeRow + 1).height ?? 15) * 4 / 3
    assert.ok(left >= 0 && left + ext!.width <= 32 * 7 + 5)
    assert.ok(top >= 0 && top + ext!.height <= rowHeight)
    assert.ok(ext!.width > 0 && ext!.height > 0)
    assert.ok(Math.abs(ext!.width / ext!.height - 2) < 0.0001)
    positions.add(`${tl.nativeCol}:${tl.nativeRow}:${tl.nativeColOff}:${tl.nativeRowOff}`)
  }
  assert.equal(positions.size, 35)
  assert.equal(sheet.getImages().at(-1)!.range.tl.nativeRow, 2)
  assert.equal(sheet.getImages().at(-1)!.range.tl.nativeCol, 4)
})

test('inventory export reports each failed image in its column and retains every successful image', async () => {
  const buffer = await image()
  const failures: Array<{ row: number; column: string; name: string }> = []
  const result = await createProductionInventoryWorkbook([
    { sku: '001', requirements: '', supplier: '', salesperson: '', purchaser: '', productImages: [attachment('product-ok'), attachment('product-missing')], cadImages: [attachment('cad-invalid'), attachment('cad-ok')], logoImages: [attachment('logo-offline'), attachment('logo-ok')] },
    { sku: '002', requirements: '', supplier: '', salesperson: '', purchaser: '', productImages: [attachment('second-ok')] },
  ], undefined, {
    loadAttachment: async (ref) => {
      if (ref.fileToken === 'product-missing') return null
      if (ref.fileToken === 'cad-invalid') return Buffer.from('invalid')
      if (ref.fileToken === 'logo-offline') throw new Error('offline')
      return buffer
    },
    onImageFailure: (failure) => { failures.push(failure) },
  })
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer)
  const sheet = workbook.worksheets[0]!
  assert.equal(sheet.getImages().length, 4)
  assert.match(String(sheet.getCell('A2').value), /product-missing.png（图片未导出/)
  assert.match(String(sheet.getCell('E2').value), /cad-invalid.png（图片未导出/)
  assert.match(String(sheet.getCell('F2').value), /logo-offline.png（图片未导出/)
  assert.deepEqual(failures, [
    { row: 2, column: '产品图', name: 'product-missing.png' },
    { row: 2, column: 'CAD图', name: 'cad-invalid.png' },
    { row: 2, column: 'LOGO图', name: 'logo-offline.png' },
  ])
  assert.equal(sheet.getCell('A2').alignment.wrapText, true)
  assert.equal(sheet.getImages().at(-1)!.range.tl.nativeRow, 2)
})

test('many failed attachments do not squeeze successful pictures out of view', async () => {
  const buffer = await image()
  const result = await createProductionInventoryWorkbook([
    { sku: '001', requirements: '', supplier: '', salesperson: '', purchaser: '',
      productImages: [
        ...Array.from({ length: 14 }, (_, index) => attachment(`failed-${index}`)),
        ...Array.from({ length: 18 }, (_, index) => attachment(`good-${index}`)),
      ] },
  ], undefined, { loadAttachment: async (ref) => ref.fileToken.startsWith('failed') ? null : buffer })
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer)
  const sheet = workbook.worksheets[0]!
  assert.equal(sheet.getImages().length, 18)
  for (const picture of sheet.getImages()) {
    assert.ok(picture.range.ext!.width >= 20)
    assert.ok(picture.range.ext!.height >= 10)
    assert.ok(Math.abs(picture.range.ext!.width / picture.range.ext!.height - 2) < 0.0001)
  }
  const cell = sheet.getCell('A2')
  assert.match(String(cell.value), /14 张图片未导出/)
  assert.match(String(cell.value), /批注/)
  const note = JSON.stringify(cell.note)
  for (let index = 0; index < 14; index += 1) assert.ok(note.includes(`failed-${index}.png`))
})

test('inventory export keeps all 77 template headers and styles after the six added columns', async () => {
  const template = new ExcelJS.Workbook()
  await template.xlsx.readFile(fileURLToPath(new URL('../assets/库存sku上传模板.xlsx', import.meta.url)))
  const result = await createProductionInventoryWorkbook([])
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  const source = template.worksheets[0]!
  const sheet = workbook.worksheets[0]!
  assert.equal(sheet.rowCount, 1)
  assert.equal(sheet.columnCount, 83)
  for (let column = 1; column <= 77; column += 1) {
    assert.deepEqual(sheet.getCell(1, column + 6).value, source.getCell(1, column).value)
    assert.deepEqual(sheet.getCell(1, column + 6).style, source.getCell(1, column).style)
    // ExcelJS omits an explicitly default-width (9) column when serializing.
    assert.equal(sheet.getColumn(column + 6).width ?? 9, source.getColumn(column).width ?? 9)
  }
  assert.equal(sheet.getImages().length, 0)
})
