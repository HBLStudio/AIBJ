import assert from 'node:assert/strict'
import test from 'node:test'
import ExcelJS from 'exceljs'
import {
  createQuoteExportWorkbook,
  detectQuoteExportImageExtension,
  getQuoteExportRowHeight,
} from './quote-export-workbook.js'
import type { QuoteExportRow } from './quote-export-row.js'

const QUOTE_DETAILS = [
  '银价：14.5',
  '预估银重：2.21g',
  '采购成本：45.68',
  '版费：20元不含样',
  '报价人：蔡奇妹',
  '报价日期：2026/07/11',
  '报价员备注：倒模重量待打样确认\n请确认镶石位置',
].join('\n')

const onePixelPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL9aQAAAABJRU5ErkJggg==', 'base64')
const onePixelWebp = Buffer.from('UklGRhwAAABXRUJQVlA4TA8AAAAvAAAAAAcQ/Y/+ByKi/wEA', 'base64')

function row(overrides: Partial<QuoteExportRow> = {}): QuoteExportRow {
  return {
    salesperson: '业务员',
    inquiryDate: '2026/07/08',
    sku: '',
    orderType: '',
    quantity: '30件',
    productionRequirements: '款式：吊坠',
    quoteDetails: '银价：14.5',
    status: '报价审核',
    attachments: [],
    ...overrides,
  }
}

test('detects image extensions used by quote export', () => {
  assert.equal(detectQuoteExportImageExtension('image/jpeg', 'image.jpg'), 'jpeg')
  assert.equal(detectQuoteExportImageExtension('', 'image.webp'), 'webp')
  assert.equal(detectQuoteExportImageExtension('image/png', ''), 'png')
})

test('row height expands for quote-detail line breaks and embedded images', () => {
  assert.equal(getQuoteExportRowHeight({ productionRequirements: '款式：吊坠\n生产要求：确认保护膜', quoteDetails: QUOTE_DETAILS }, 2), 172)
  assert.equal(getQuoteExportRowHeight({ productionRequirements: '款式：吊坠', quoteDetails: '银价：14.5' }, 2), 164)
  assert.equal(getQuoteExportRowHeight({
    productionRequirements: '第一行\n第二行\n第三行\n第四行\n第五行\n第六行\n第七行\n第八行\n第九行',
    quoteDetails: '银价：14.5',
  }, 0), 192)
})

test('workbook uses the legacy quote-export column layout and embeds images', async () => {
  const result = await createQuoteExportWorkbook([
    row({
      productionRequirements: '款式：吊坠\n生产要求：确认保护膜',
      quoteDetails: QUOTE_DETAILS,
      attachments: [{ name: 'one.png' }, { name: 'two.png' }],
    }),
    row({ attachments: [{ name: 'three.png' }, { name: 'four.png' }] }),
    row({
      productionRequirements: '第一行\n第二行\n第三行\n第四行\n第五行\n第六行\n第七行\n第八行\n第九行',
    }),
  ], {
    exportedAt: new Date('2026-07-14T02:00:00.000Z'),
    loadImage: async () => ({ buffer: onePixelPng, contentType: 'image/png' }),
  })
  assert.match(result.fileName, /^报价导出_20260714\.xlsx$/)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  const sheet = workbook.getWorksheet('报价导出')
  assert.equal(sheet?.getCell('A1').value, '序号')
  assert.equal(sheet?.getCell('I1').value, '报价格明细')
  assert.equal(sheet?.getCell('J1').value, '导出时状态')
  assert.equal(sheet?.getCell('A2').value, 1)
  assert.equal(sheet?.getCell('F2').value, '款式：吊坠\n生产要求：确认保护膜')
  assert.equal(sheet?.getCell('I2').value, QUOTE_DETAILS)
  assert.equal(sheet?.getCell('J2').value, '报价审核')
  assert.equal(sheet?.getCell('F2').alignment?.wrapText, true)
  assert.equal(sheet?.getCell('I2').alignment?.wrapText, true)
  assert.equal(sheet?.getRow(2).height, 172)
  assert.equal(sheet?.getRow(3).height, 164)
  assert.equal(sheet?.getRow(4).height, 192)
  assert.equal(sheet?.getImages().length, 4)
})

test('workbook fails closed when a product image cannot be loaded', async () => {
  await assert.rejects(
    createQuoteExportWorkbook([row({ attachments: [{ name: 'missing.png', fileToken: 'tok' }] })], {
      loadImage: async () => null,
    }),
    /quote_export_image_unavailable/,
  )
})

test('workbook converts webp product images to png before embedding', async () => {
  const result = await createQuoteExportWorkbook([row({ attachments: [{ name: 'shot.webp' }] })], {
    loadImage: async () => ({ buffer: onePixelWebp, contentType: 'image/webp' }),
  })
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  const sheet = workbook.getWorksheet('报价导出')
  assert.equal(sheet?.getImages().length, 1)
})

test('workbook still rejects unconvertible product images', async () => {
  await assert.rejects(
    createQuoteExportWorkbook([row({ attachments: [{ name: 'shot.webp' }] })], {
      loadImage: async () => ({ buffer: Buffer.from('RIFF....WEBP'), contentType: 'image/webp' }),
    }),
    /quote_export_image_invalid/,
  )
})
