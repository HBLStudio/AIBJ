import ExcelJS from 'exceljs'
import { toExcelEmbeddableImage } from './excel-export-image.js'
import { formatChinaDate, type QuoteExportImageRef, type QuoteExportRow } from './quote-export-row.js'

export const QUOTE_EXPORT_COLUMNS = [
  { header: '序号', key: 'sequence', width: 8 },
  { header: '业务员', key: 'salesperson', width: 14 },
  { header: '询价日期', key: 'inquiryDate', width: 15 },
  { header: 'SKU', key: 'sku', width: 14 },
  { header: '图片', key: 'images', width: 28 },
  { header: '生产要求', key: 'productionRequirements', width: 42 },
  { header: '订单类型', key: 'orderType', width: 14 },
  { header: '数量', key: 'quantity', width: 12 },
  { header: '报价格明细', key: 'quoteDetails', width: 36 },
  { header: '导出时状态', key: 'status', width: 16 },
] as const

export const QUOTE_EXPORT_XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

const MIN_EXPORT_ROW_HEIGHT = 84
const EXPORT_IMAGE_ROW_HEIGHT = 82
const EXPORT_TEXT_LINE_HEIGHT = 20
const EXPORT_TEXT_VERTICAL_PADDING = 12

export type QuoteExportImage = { buffer: Buffer; contentType?: string; name?: string }
type ExcelImageExtension = NonNullable<ExcelJS.Image['extension']>
type LoadedImage = { buffer: Buffer; extension: ExcelImageExtension }

function excelMediaBuffer(buffer: Uint8Array): NonNullable<ExcelJS.Image['buffer']> {
  return Buffer.from(buffer) as unknown as NonNullable<ExcelJS.Image['buffer']>
}

export function quoteExportFileName(exportedAt: Date) {
  const stamp = formatChinaDate(exportedAt).replace(/\//g, '')
  return `报价导出_${stamp || 'unknown'}.xlsx`
}

export function detectQuoteExportImageExtension(contentType?: string, filename?: string, buffer?: Buffer): ExcelImageExtension | 'webp' | null {
  const type = (contentType ?? '').toLowerCase().split(';')[0]?.trim() ?? ''
  if (type.includes('png')) return 'png'
  if (type.includes('jpeg') || type.includes('jpg')) return 'jpeg'
  if (type.includes('gif')) return 'gif'
  if (type.includes('webp')) return 'webp'
  const name = (filename ?? '').toLowerCase()
  if (name.endsWith('.png')) return 'png'
  if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'jpeg'
  if (name.endsWith('.gif')) return 'gif'
  if (name.endsWith('.webp')) return 'webp'
  if (buffer && buffer.length >= 12) {
    if (buffer[0] === 0x89 && buffer[1] === 0x50) return 'png'
    if (buffer[0] === 0xff && buffer[1] === 0xd8) return 'jpeg'
    if (buffer[0] === 0x47 && buffer[1] === 0x49) return 'gif'
    if (buffer[0] === 0x52 && buffer[1] === 0x49 && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp'
  }
  return null
}

function explicitLineCount(value: string) {
  return String(value ?? '').split(/\r\n|\r|\n/).length
}

export function getQuoteExportRowHeight(row: Pick<QuoteExportRow, 'productionRequirements' | 'quoteDetails'>, imageCount: number) {
  const textLineCount = Math.max(explicitLineCount(row.productionRequirements), explicitLineCount(row.quoteDetails))
  return Math.max(MIN_EXPORT_ROW_HEIGHT, imageCount * EXPORT_IMAGE_ROW_HEIGHT, textLineCount * EXPORT_TEXT_LINE_HEIGHT + EXPORT_TEXT_VERTICAL_PADDING)
}

export async function createQuoteExportWorkbook(
  rows: QuoteExportRow[],
  options: {
    exportedAt?: Date
    loadImage: (attachment: QuoteExportImageRef) => Promise<QuoteExportImage | null>
  },
) {
  if (!rows.length) throw new Error('quote_export_empty')
  const exportedAt = options.exportedAt instanceof Date ? options.exportedAt : new Date()
  const workbook = new ExcelJS.Workbook()
  workbook.creator = '尚达 PCM 报价工作台'
  workbook.created = exportedAt
  const worksheet = workbook.addWorksheet('报价导出', { views: [{ state: 'frozen', ySplit: 1 }] })
  worksheet.columns = QUOTE_EXPORT_COLUMNS.map(({ key, width }) => ({ key, width }))
  const header = worksheet.getRow(1)
  header.values = QUOTE_EXPORT_COLUMNS.map((column) => column.header)
  header.height = 28
  header.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FF172033' } }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFC6E0B4' } }
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
    cell.border = {
      top: { style: 'thin', color: { argb: 'FF5B6D57' } },
      left: { style: 'thin', color: { argb: 'FF5B6D57' } },
      bottom: { style: 'thin', color: { argb: 'FF5B6D57' } },
      right: { style: 'thin', color: { argb: 'FF5B6D57' } },
    }
  })
  worksheet.autoFilter = { from: 'A1', to: `J${Math.max(1, rows.length + 1)}` }

  for (const [index, rowData] of rows.entries()) {
    const rowNumber = index + 2
    const images: LoadedImage[] = []
    for (const attachment of rowData.attachments) {
      const loaded = await options.loadImage(attachment)
      if (!loaded?.buffer?.length) throw new Error('quote_export_image_unavailable')
      const extension = detectQuoteExportImageExtension(loaded.contentType, attachment.name ?? loaded.name, loaded.buffer)
      const image = await toExcelEmbeddableImage(loaded.buffer, extension)
      if (!image) throw new Error('quote_export_image_invalid')
      images.push(image)
    }
    const row = worksheet.getRow(rowNumber)
    row.values = [
      index + 1,
      rowData.salesperson,
      rowData.inquiryDate,
      rowData.sku,
      '',
      rowData.productionRequirements,
      rowData.orderType,
      rowData.quantity,
      rowData.quoteDetails,
      rowData.status,
    ]
    row.height = getQuoteExportRowHeight(rowData, images.length)
    row.eachCell((cell) => {
      cell.alignment = { vertical: 'top', horizontal: 'left', wrapText: true }
      cell.border = {
        top: { style: 'thin', color: { argb: 'FF8E9B8A' } },
        left: { style: 'thin', color: { argb: 'FF8E9B8A' } },
        bottom: { style: 'thin', color: { argb: 'FF8E9B8A' } },
        right: { style: 'thin', color: { argb: 'FF8E9B8A' } },
      }
    })
    ;[1, 2, 3, 4, 5, 7, 8, 10].forEach((column) => {
      row.getCell(column).alignment = { vertical: 'middle', horizontal: 'center', wrapText: true }
    })
    images.forEach((image, imageIndex) => {
      const imageId = workbook.addImage({ buffer: excelMediaBuffer(image.buffer), extension: image.extension })
      worksheet.addImage(imageId, {
        tl: { col: 4.06, row: rowNumber - 1 + (imageIndex / images.length) },
        ext: { width: 145, height: 76 },
      })
    })
  }

  return {
    buffer: Buffer.from(await workbook.xlsx.writeBuffer()),
    fileName: quoteExportFileName(exportedAt),
  }
}
