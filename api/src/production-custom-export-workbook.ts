import ExcelJS from 'exceljs'
import { createHash } from 'node:crypto'
import { PRODUCTION_TIMELINESS_EXPORT_FIELDS } from '../../shared/production-custom-export.js'
import {
  prepareProductionCustomExportImage,
  productionCustomExportIsImage,
  type ProductionCustomExportAttachment,
  type ProductionCustomExportAttachmentData,
  type ProductionCustomExportImage,
} from './production-custom-export-images.js'
import type { ProductionCustomExportCell } from './production-custom-export-values.js'

const textColumns = new Set(['mabangOrder', 'sku', 'businessSku', 'followerSku', 'recordId'])
const wideColumns = new Set(['sku', 'businessSku', 'followerSku', 'recordId', 'mabangOrder', 'productionRequirements', 'followerRequirements', 'quoteDetails', 'remark', 'supplierNote'])
const wrappedColumns = new Set(['productionRequirements', 'followerRequirements', 'quoteDetails', 'remark', 'supplierNote', 'image', 'customerLogos', 'dxfFiles', 'packagingImages', 'cadImages', 'sampleImages', 'moldImages', 'finalConfirmationImages'])

const timelinessColumns = new Set<string>(PRODUCTION_TIMELINESS_EXPORT_FIELDS.map(({ id }) => id))

export class ProductionCustomExportTooLargeError extends Error {}

type ImageFailure = { row: number; field: string; name: string }
type ImageGroup = { column: number; images: ProductionCustomExportImage[]; textHeight: number }

function grid(count: number) {
  const columns = count === 1 ? 1 : count <= 4 ? 2 : 3
  return { columns, rows: Math.ceil(count / columns) }
}

function textLines(text: string, columnWidth: number) {
  if (!text) return 0
  const lineWidth = Math.max(1, columnWidth - 2)
  return text.split('\n').reduce((sum, line) => {
    const length = [...line].reduce((width, char) => width + (char.charCodeAt(0) > 255 ? 2 : 1), 0)
    return sum + Math.max(1, Math.ceil(length / lineWidth))
  }, 0)
}

async function resolveCell(value: ProductionCustomExportCell, input: {
  loadAttachment?: (ref: ProductionCustomExportAttachment) => Promise<ProductionCustomExportAttachmentData | null>
  onImageFailure?: (failure: ImageFailure) => void
}, position: Omit<ImageFailure, 'name'>) {
  if (typeof value !== 'object') return { value, images: [] as ProductionCustomExportImage[] }
  const notes: string[] = []
  const images: ProductionCustomExportImage[] = []
  for (const ref of value.attachments) {
    if (productionCustomExportIsImage(ref) === false) { notes.push(ref.name); continue }
    try {
      const loaded = await input.loadAttachment?.(ref)
      if (!loaded?.buffer.length) throw new Error('image_unavailable')
      if (productionCustomExportIsImage({ name: ref.name, contentType: loaded.contentType }) === false) {
        notes.push(ref.name)
        continue
      }
      images.push(await prepareProductionCustomExportImage(loaded.buffer))
    } catch {
      notes.push(`${ref.name}（图片未导出，请重试或在系统查看原图）`)
      input.onImageFailure?.({ ...position, name: ref.name })
    }
  }
  return { value: notes.join('\n'), images }
}

export async function createProductionCustomExportWorkbook(input: {
  fields: string[]; headers: string[]; rows: ProductionCustomExportCell[][]
  loadAttachment?: (ref: ProductionCustomExportAttachment) => Promise<ProductionCustomExportAttachmentData | null>
  onImageFailure?: (failure: ImageFailure) => void
}, exportedAt = new Date()) {
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('生产单')
  const mediaIds = new Map<string, number>()
  let imageBytes = 0
  sheet.views = [{ state: 'frozen', ySplit: 1 }]
  const header = sheet.addRow(input.headers)
  header.font = { bold: true }
  header.alignment = { vertical: 'middle' }
  input.fields.forEach((field, index) => {
    const column = sheet.getColumn(index + 1)
    const label = input.headers[index] ?? ''
    const headerWidth = label.length * 2 + 6
    column.width = ['image', 'customerLogos', 'dxfFiles', 'packagingImages', 'cadImages', 'sampleImages', 'moldImages', 'finalConfirmationImages'].includes(field)
      ? 32 : wideColumns.has(field) ? 28 : Math.min(24, Math.max(14, headerWidth))
    if (timelinessColumns.has(field)) column.width = Math.max(22, headerWidth)
    if (textColumns.has(field)) column.numFmt = '@'
    if (wrappedColumns.has(field)) column.alignment = { wrapText: true, vertical: 'top' }
  })
  for (const [index, values] of input.rows.entries()) {
    const cells: (string | number | null)[] = []
    const groups: ImageGroup[] = []
    for (const [column, value] of values.entries()) {
      const cell = await resolveCell(value, input, { row: index + 2, field: input.fields[column] ?? '' })
      cells.push(cell.value === '' ? null : cell.value)
      if (cell.images.length) {
        const lines = textLines(String(cell.value), sheet.getColumn(column + 1).width ?? 32)
        groups.push({ column: column + 1, images: cell.images, textHeight: lines * 20 })
      }
    }
    const row = sheet.addRow(cells)
    row.alignment = { vertical: 'top' }
    let lines = 1
    cells.forEach((value, column) => {
      const text = String(value ?? '')
      const wrapped = wrappedColumns.has(input.fields[column] ?? '')
      if (wrapped) row.getCell(column + 1).alignment = { wrapText: true, vertical: 'top' }
      lines = Math.max(lines, wrapped ? textLines(text, sheet.getColumn(column + 1).width ?? 32) : text.split('\n').length)
    })
    if (lines > 1) row.height = Math.min(409, 16 * lines)
    if (groups.length) row.height = Math.min(409, Math.max(row.height ?? 15, ...groups.map((group) => (grid(group.images.length).rows * 120 + group.textHeight + 12) * 0.75)))
    for (const group of groups) {
      const layout = grid(group.images.length)
      const cellWidth = (sheet.getColumn(group.column).width ?? 32) * 7 + 5
      const cellHeight = (row.height ?? 15) * 4 / 3
      const tileWidth = (cellWidth - 12) / layout.columns
      const imageTop = Math.min(group.textHeight, cellHeight - 24) + 6
      const tileHeight = Math.max(1, (cellHeight - imageTop - 6) / layout.rows)
      for (const [imageIndex, image] of group.images.entries()) {
        const key = createHash('sha256').update(image.buffer).digest('hex')
        let imageId = mediaIds.get(key)
        if (imageId === undefined) {
          imageBytes += image.buffer.length
          if (imageBytes > 64 * 1024 * 1024) throw new ProductionCustomExportTooLargeError('production_custom_export_too_large')
          imageId = workbook.addImage({ buffer: image.buffer as unknown as NonNullable<ExcelJS.Image['buffer']>, extension: 'png' })
          mediaIds.set(key, imageId)
        }
        const scale = Math.min((tileWidth - 6) / image.width, (tileHeight - 6) / image.height)
        const width = Math.max(1, image.width * scale)
        const height = Math.max(1, image.height * scale)
        const left = 6 + imageIndex % layout.columns * tileWidth + (tileWidth - width) / 2
        const top = imageTop + Math.floor(imageIndex / layout.columns) * tileHeight + (tileHeight - height) / 2
        sheet.addImage(imageId, {
          tl: { nativeCol: group.column - 1, nativeColOff: Math.round(left * 9525), nativeRow: index + 1, nativeRowOff: Math.round(top * 9525) },
          ext: { width, height }, editAs: 'oneCell',
        } as unknown as Parameters<ExcelJS.Worksheet['addImage']>[1])
      }
    }
  }
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(exportedAt).replaceAll('-', '')
  const buffer = Buffer.from(await workbook.xlsx.writeBuffer())
  return { buffer, fileName: `生产单自定义导出_${day}.xlsx` }
}
