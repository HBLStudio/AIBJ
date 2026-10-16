import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ExcelJS from 'exceljs'
import { resolveRepoRoot } from '../../shared/config.js'
import { toExcelEmbeddableImage } from './excel-export-image.js'
import { formatChinaDate } from './quote-export-row.js'
import type { LaborReaderExportImageRef, LaborReaderExportRow } from './labor-reader-export-row.js'

export const LABOR_READER_EXPORT_XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
export const LABOR_READER_EXPORT_IO_CONCURRENCY = 8

export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  mapper: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (!items.length) return []
  const results = new Array<R>(items.length)
  let next = 0
  const workerCount = Math.max(1, Math.min(Math.floor(limit) || 1, items.length))
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (true) {
      const index = next
      next += 1
      if (index >= items.length) return
      results[index] = await mapper(items[index] as T, index)
    }
  }))
  return results
}

export type LaborReaderExportImage = { buffer: Buffer; contentType?: string; name?: string }

type ExcelImageExtension = NonNullable<ExcelJS.Image['extension']>
type LoadedImage = { buffer: Buffer; extension: ExcelImageExtension }

function excelMediaBuffer(buffer: Uint8Array): NonNullable<ExcelJS.Image['buffer']> {
  return Buffer.from(buffer) as unknown as NonNullable<ExcelJS.Image['buffer']>
}

function cellText(value: unknown): string {
  if (value == null) return ''
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value).trim()
  if (Array.isArray(value)) return value.map(cellText).filter(Boolean).join('、')
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>
    return cellText(record.text ?? record.name ?? record.value ?? record.result ?? record.richText)
  }
  return String(value).trim()
}

function canonicalHeader(value: unknown) {
  const text = cellText(value).replace(/\s+/g, '')
  if (text.startsWith('业务成本')) return '业务成本'
  if (text.startsWith('铜货预估重量')) return '铜货预估重量'
  return text
}

export function laborReaderExportFileName(exportedAt: Date) {
  const stamp = formatChinaDate(exportedAt).replace(/\//g, '')
  return `确认工费_${stamp || 'unknown'}.xlsx`
}

export function resolveLaborReaderTemplatePath() {
  const primary = path.join(resolveRepoRoot(), 'api', 'assets', '确认工费.xlsx')
  if (fs.existsSync(primary)) return primary
  return path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', '确认工费.xlsx')
}

export function detectLaborReaderImageExtension(contentType?: string, filename?: string, buffer?: Buffer): ExcelImageExtension | 'webp' | null {
  const type = (contentType ?? '').toLowerCase()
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

function headerColumns(worksheet: ExcelJS.Worksheet, headerRow: number) {
  const columns = new Map<string, number[]>()
  worksheet.getRow(headerRow).eachCell({ includeEmpty: true }, (cell, column) => {
    const header = canonicalHeader(cell.value)
    if (!header) return
    const list = columns.get(header) ?? []
    list.push(column)
    columns.set(header, list)
  })
  return columns
}

function templateLayout(worksheet: ExcelJS.Worksheet) {
  for (let rowNumber = 1; rowNumber <= worksheet.rowCount; rowNumber += 1) {
    if (canonicalHeader(worksheet.getRow(rowNumber).getCell(1).value) === '序号') {
      return { headerRow: rowNumber, dataRow: rowNumber + 1 }
    }
  }
  throw new Error('labor_reader_template_missing')
}

function setRowCell(
  worksheet: ExcelJS.Worksheet,
  rowNumber: number,
  columns: Map<string, number[]>,
  header: string,
  value: ExcelJS.CellValue,
  occurrence = 0,
) {
  const column = columns.get(header)?.[occurrence]
  if (column) worksheet.getCell(rowNumber, column).value = value
}

function ensureDataRows(worksheet: ExcelJS.Worksheet, count: number, dataRow: number) {
  if (count > 1) worksheet.duplicateRow(dataRow, count - 1, true)
}

function columnWidthPixels(worksheet: ExcelJS.Worksheet, column: number) {
  const width = Number(worksheet.getColumn(column).width)
  return Math.max(1, Math.round((Number.isFinite(width) ? width : 8.43) * 7 + 5))
}

function rowHeightPixels(worksheet: ExcelJS.Worksheet, rowNumber: number) {
  const height = Number(worksheet.getRow(rowNumber).height)
  return Math.max(1, Math.round((Number.isFinite(height) ? height : 15) * 4 / 3))
}

function addImages(workbook: ExcelJS.Workbook, worksheet: ExcelJS.Worksheet, images: LoadedImage[], column: number | undefined, rowNumber: number) {
  if (!images.length || !column) return
  const gridColumns = images.length === 1 ? 1 : 2
  const gridRows = Math.ceil(images.length / gridColumns)
  const cellWidth = columnWidthPixels(worksheet, column)
  const cellHeight = rowHeightPixels(worksheet, rowNumber)
  const tileWidth = cellWidth / gridColumns
  const tileHeight = cellHeight / gridRows
  const padding = 2
  images.forEach((image, index) => {
    const gridColumn = index % gridColumns
    const gridRow = Math.floor(index / gridColumns)
    const imageId = workbook.addImage({ buffer: excelMediaBuffer(image.buffer), extension: image.extension })
    worksheet.addImage(imageId, {
      tl: { col: column - 1 + (gridColumn * tileWidth + padding) / cellWidth, row: rowNumber - 1 + (gridRow * tileHeight + padding) / cellHeight },
      ext: { width: Math.max(1, Math.round(tileWidth - padding * 2)), height: Math.max(1, Math.round(tileHeight - padding * 2)) },
      editAs: 'oneCell',
    })
  })
}

async function loadImages(
  attachments: LaborReaderExportImageRef[],
  loadImage: (attachment: LaborReaderExportImageRef) => Promise<LaborReaderExportImage | null>,
) {
  const images: LoadedImage[] = []
  for (const attachment of attachments) {
    try {
      const loaded = await loadImage(attachment)
      if (!loaded?.buffer?.length) continue
      const extension = detectLaborReaderImageExtension(loaded.contentType, attachment.name ?? loaded.name, loaded.buffer)
      const image = await toExcelEmbeddableImage(loaded.buffer, extension)
      if (image) images.push(image)
    } catch {
      // A stale Feishu attachment must not block the whole export.
    }
  }
  return images
}

function fillRow(
  worksheet: ExcelJS.Worksheet,
  rowNumber: number,
  columns: Map<string, number[]>,
  row: LaborReaderExportRow,
) {
  const emptyable = (value: number | string | '' | null) => (value == null || value === '' ? null : value)
  setRowCell(worksheet, rowNumber, columns, '序号', row.sequence)
  setRowCell(worksheet, rowNumber, columns, '下单时间', emptyable(row.orderDate))
  setRowCell(worksheet, rowNumber, columns, '供应商', emptyable(row.supplier))
  setRowCell(worksheet, rowNumber, columns, 'SKU', emptyable(row.sku))
  setRowCell(worksheet, rowNumber, columns, '图片', null)
  setRowCell(worksheet, rowNumber, columns, '规格', emptyable(row.productionRequirements))
  setRowCell(worksheet, rowNumber, columns, '数量', emptyable(row.quantity))
  setRowCell(worksheet, rowNumber, columns, '工费', row.laborFee)
  setRowCell(worksheet, rowNumber, columns, '版费', row.supplierPlateFee, 0)
  setRowCell(worksheet, rowNumber, columns, '备注', emptyable(row.note))
  setRowCell(worksheet, rowNumber, columns, '预计工费', row.estimatedLaborFee)
  setRowCell(worksheet, rowNumber, columns, '业务成本', row.businessCost)
  setRowCell(worksheet, rowNumber, columns, '合计成本', row.totalCost)
  setRowCell(worksheet, rowNumber, columns, '铜货预估重量', row.copperWeight)
  setRowCell(worksheet, rowNumber, columns, '无需倒模银重', row.silverNoCasting)
  setRowCell(worksheet, rowNumber, columns, '预估银重', row.silverWeight)
  setRowCell(worksheet, rowNumber, columns, '倒膜费', row.castingFee)
  setRowCell(worksheet, rowNumber, columns, '蜡镶数量', row.waxSettingQty)
  setRowCell(worksheet, rowNumber, columns, '手镶数量', row.handSettingQty)
  setRowCell(worksheet, rowNumber, columns, '执膜+抛光', row.polishing)
  setRowCell(worksheet, rowNumber, columns, '电镀', row.plating)
  setRowCell(worksheet, rowNumber, columns, '焊接费', row.welding)
  setRowCell(worksheet, rowNumber, columns, '其它费', row.otherFee)
  setRowCell(worksheet, rowNumber, columns, '链子', row.chain)
  setRowCell(worksheet, rowNumber, columns, '利润', row.profit)
  setRowCell(worksheet, rowNumber, columns, '石头费', row.stoneFee)
  setRowCell(worksheet, rowNumber, columns, '销售价格', row.salesPrice)
  setRowCell(worksheet, rowNumber, columns, '版费', row.customerPlateFee, 1)
  setRowCell(worksheet, rowNumber, columns, '报价信息', emptyable(row.quoteInfo))
  setRowCell(worksheet, rowNumber, columns, '报价预估成本', row.quoteCost)
}

export async function createLaborReaderExportWorkbook(
  rows: LaborReaderExportRow[],
  options: {
    exportedAt?: Date
    templatePath?: string
    loadImage: (attachment: LaborReaderExportImageRef) => Promise<LaborReaderExportImage | null>
  },
) {
  if (!rows.length) throw new Error('labor_reader_export_empty')
  const templatePath = options.templatePath ?? resolveLaborReaderTemplatePath()
  if (!fs.existsSync(templatePath)) throw new Error('labor_reader_template_missing')
  const exportedAt = options.exportedAt instanceof Date ? options.exportedAt : new Date()
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.readFile(templatePath)
  const worksheet = workbook.worksheets[0]
  if (!worksheet) throw new Error('labor_reader_template_missing')
  const layout = templateLayout(worksheet)
  ensureDataRows(worksheet, rows.length, layout.dataRow)
  const columns = headerColumns(worksheet, layout.headerRow)
  ;(worksheet as ExcelJS.Worksheet & { _media?: unknown[] })._media = []
  const imagesByRow = await mapWithConcurrency(rows, LABOR_READER_EXPORT_IO_CONCURRENCY, (row) => (
    loadImages(row.attachments, options.loadImage)
  ))
  for (const [index, row] of rows.entries()) {
    const rowNumber = layout.dataRow + index
    fillRow(worksheet, rowNumber, columns, row)
    addImages(workbook, worksheet, imagesByRow[index] ?? [], columns.get('图片')?.[0], rowNumber)
  }
  return {
    buffer: Buffer.from(await workbook.xlsx.writeBuffer()),
    fileName: laborReaderExportFileName(exportedAt),
  }
}
