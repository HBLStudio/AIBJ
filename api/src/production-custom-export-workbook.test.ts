import assert from 'node:assert/strict'
import test from 'node:test'
import ExcelJS from 'exceljs'
import sharp from 'sharp'
import { createProductionCustomExportWorkbook } from './production-custom-export-workbook.js'

const attachment = (fileToken: string, name = `${fileToken}.png`, contentType?: string) => ({ fileToken, name, contentType })
const image = () => sharp({ create: { width: 120, height: 60, channels: 4, background: '#288760' } }).png().toBuffer()

test('custom export embeds every picture in its selected column and row, including repeated names', async () => {
  const buffer = await image()
  const loaded: string[] = []
  const result = await createProductionCustomExportWorkbook({
    fields: ['customerLogos', 'sku', 'image', 'cadImages', 'finalConfirmationImages'],
    headers: ['LOGO图', 'SKU', '产品图', 'CAD 图', '最终确认图片'],
    rows: [
      [{ attachments: [attachment('logo')] }, '00123', { attachments: [attachment('front', 'image.png'), attachment('side', 'image.png')] }, { attachments: [attachment('cad')] }, { attachments: [attachment('final')] }],
      ['', '00002', { attachments: [attachment('second')] }, '', ''],
    ],
    loadAttachment: async (ref) => { loaded.push(ref.fileToken); return { buffer } },
  })
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer)
  const sheet = workbook.getWorksheet('生产单')!
  assert.deepEqual(loaded, ['logo', 'front', 'side', 'cad', 'final', 'second'])
  assert.equal(sheet.getCell('B2').value, '00123')
  assert.equal(sheet.getCell('B2').numFmt, '@')
  assert.equal(sheet.getCell('C2').value, null)
  const pictures = sheet.getImages()
  assert.equal(pictures.length, 6)
  assert.deepEqual(pictures.map((picture) => [picture.range.tl.nativeCol, picture.range.tl.nativeRow]), [[0, 1], [2, 1], [2, 1], [3, 1], [4, 1], [2, 2]])
  assert.notEqual(pictures[1]!.range.tl.nativeColOff, pictures[2]!.range.tl.nativeColOff)
  assert.ok((sheet.getRow(2).height ?? 0) >= 90)
})

test('mixed files and failed images remain readable beside successful embedded images', async () => {
  const buffer = await image()
  const loaded: string[] = []
  const failures: string[] = []
  const result = await createProductionCustomExportWorkbook({
    fields: ['moldImages', 'dxfFiles', 'packagingImages', 'sampleImages'],
    headers: ['模具影像', 'DXF', '包装图', '样品实物图'],
    rows: [[
      { attachments: [attachment('good'), attachment('video', 'mold.mp4'), attachment('missing')] },
      { attachments: [attachment('drawing', 'drawing.dxf')] },
      { attachments: [attachment('bad')] },
      { attachments: [attachment('webp', 'sample.webp')] },
    ]],
    loadAttachment: async (ref) => {
      loaded.push(ref.fileToken)
      if (ref.fileToken === 'missing') throw new Error('offline')
      if (ref.fileToken === 'bad') return { buffer: Buffer.from('invalid image') }
      return { buffer: ref.fileToken === 'webp' ? await sharp(buffer).webp().toBuffer() : buffer }
    },
    onImageFailure: ({ name }) => { failures.push(name) },
  })
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer)
  const sheet = workbook.getWorksheet('生产单')!
  assert.deepEqual(loaded, ['good', 'missing', 'bad', 'webp'])
  assert.deepEqual(failures, ['missing.png', 'bad.png'])
  assert.equal(sheet.getImages().length, 2)
  assert.match(String(sheet.getCell('A2').value), /mold\.mp4/)
  assert.match(String(sheet.getCell('A2').value), /missing\.png（图片未导出/)
  assert.equal(sheet.getCell('B2').value, 'drawing.dxf')
  assert.match(String(sheet.getCell('C2').value), /bad\.png（图片未导出/)
  assert.equal(sheet.getCell('C2').alignment.wrapText, true)
  assert.equal(sheet.getCell('D2').value, null)
  assert(workbook.model.media?.every((media) => media.extension === 'png'))
})

test('a missing attachment and an empty image cell do not prevent a text-only workbook', async () => {
  const result = await createProductionCustomExportWorkbook({
    fields: ['image', 'sku'], headers: ['产品图', 'SKU'],
    rows: [[{ attachments: [attachment('missing')] }, '001'], [{ attachments: [] }, '002']],
    loadAttachment: async () => null,
  })
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer)
  const sheet = workbook.getWorksheet('生产单')!
  assert.equal(sheet.getImages().length, 0)
  assert.match(String(sheet.getCell('A2').value), /missing\.png（图片未导出/)
  assert.equal(sheet.getCell('A2').alignment.wrapText, true)
  assert.ok((sheet.getRow(2).height ?? 15) >= 30)
  assert.equal(sheet.getCell('A3').value, null)
  assert.equal(sheet.getCell('B3').value, '002')
})

test('many pictures stay inside their own cells at the Excel row height limit', async () => {
  const buffer = await image()
  const result = await createProductionCustomExportWorkbook({
    fields: ['image', 'sku'], headers: ['产品图', 'SKU'],
    rows: [
      [{ attachments: Array.from({ length: 18 }, (_, index) => attachment(String(index))) }, '001'],
      [{ attachments: [attachment('next-row')] }, '002'],
    ],
    loadAttachment: async () => ({ buffer }),
  })
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer)
  const sheet = workbook.getWorksheet('生产单')!
  assert.equal(sheet.getRow(2).height, 409)
  assert.equal(sheet.getImages().length, 19)
  assert.equal(workbook.model.media?.length, 1)
  for (const picture of sheet.getImages()) {
    const left = picture.range.tl.nativeColOff / 9525
    const top = picture.range.tl.nativeRowOff / 9525
    const size = picture.range.ext!
    const rowHeight = (sheet.getRow(picture.range.tl.nativeRow + 1).height ?? 15) * 4 / 3
    assert.ok(left >= 0 && left + size.width <= 32 * 7 + 5)
    assert.ok(top >= 0 && top + size.height <= rowHeight)
    assert.ok(size.width > 0 && size.height > 0)
    assert.ok(Math.abs(size.width / size.height - 2) < 0.0001)
  }
})
