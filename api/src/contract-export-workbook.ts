import ExcelJS from 'exceljs'
import { supplierContractLineAmount } from './contract-export-amount.js'
import { preserveContractExportRowMerges } from './contract-export-row-merges.js'
import fs from 'node:fs'
import {
contractExportFileName,
contractExportSheetKind,
formatChinaDate,
formatChinaShortDate,
supplierDueDate,
} from './contract-export-dates.js'
import { addContractExportImages, type ContractExportImageKind } from './contract-export-images.js'
import { applyContractExportPrintSetup } from './contract-export-print.js'
import { fitContractExportDataRow } from './contract-export-row-height.js'
import { CONTRACT_EXPORT_BODY_FONT_SIZE, CONTRACT_EXPORT_MATCH_CODE_HEADER, SAMPLE_FEE_EXPORT_HEADER, SUPPLIER_NOTES_EXPORT_HEADER, applyContractExportFont, applyContractExportThemeFont, cellText, cloneTemplateSheet, contractExportSheetName, ensureHiddenMatchCodeColumn, findTotalRowNumber, supplierExportHeaderColumns, resolveContractTemplatePath, templateLayout } from './contract-export-template.js'
import { toExcelEmbeddableImage } from './excel-export-image.js'
import { compareContractExportSkus } from './contract-export-sku-order.js'
import type { LaborImageDownloadRef } from './labor-image-download-context.js'
export { applyContractExportFont, CONTRACT_EXPORT_BODY_FONT_SIZE, CONTRACT_EXPORT_FONT_NAME, CONTRACT_EXPORT_TITLE_FONT_SIZE, CONTRACT_EXPORT_TITLE_ROW_COUNT, contractExportSheetName, resolveContractTemplatePath } from './contract-export-template.js'
export type { ContractExportImageKind }

export type ContractExportImage = { buffer: Buffer; contentType?: string; name?: string; extension?: 'jpeg' | 'png' | 'gif' | 'webp' }
export type ContractExportImageRef = LaborImageDownloadRef & {
  kind?: ContractExportImageKind
}
export type ContractExportRecord = {
  matchCode?: string
  material: string
  supplier: string
  sku: string
  productionRequirements: string
  quantity: number | ''
  laborFee: number
  versionFee: number
  sampleFee?: number | ''
  orderType: string
  handler: string
  quoteNotes: string
  /** 图片列：设计开发不锈钢用产品图，有包装图时各占一半；其余仍用 LOGO图+CAD图 */
  cadImages: ContractExportImageRef[]
  supplierRemarkImages: ContractExportImageRef[]
  supplierDueDays?: number
  silverPrice: number | ''
  stoneWeight: number | ''
  singleSilverWeight: number | ''
  totalSilverWeight: number | ''
}

export type ContractExportGroup = {
  templateSheetName: string
  supplier: string
  records: ContractExportRecord[]
}

type ExcelImageExtension = NonNullable<ExcelJS.Image['extension']>
type LoadedImage = { buffer: Buffer; extension: ExcelImageExtension; kind?: ContractExportImageKind }

function excelMediaBuffer(buffer: Uint8Array): NonNullable<ExcelJS.Image['buffer']> {
  return Buffer.from(buffer) as unknown as NonNullable<ExcelJS.Image['buffer']>
}

export function detectImageExtension(contentType?: string, filename?: string, buffer?: Buffer): ExcelImageExtension | 'webp' | null {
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

export function groupContractExportRecords(records: ContractExportRecord[]): ContractExportGroup[] {
  const groups = new Map<string, ContractExportGroup>()
  for (const record of records) {
    const supplier = record.supplier.trim() || '未命名供应商'
    const templateSheetName = contractExportSheetKind(record.material)
    const key = `${templateSheetName}\u0000${supplier}`
    const existing = groups.get(key)
    if (existing) existing.records.push(record)
    else groups.set(key, { templateSheetName, supplier, records: [record] })
  }
  for (const group of groups.values()) {
    group.records.sort((left, right) => compareContractExportSkus(left.sku, right.sku))
  }
  return [...groups.values()]
}

const CONTRACT_EXPORT_WEIGHT_HEADERS = new Set(['石头重量', '单个银重', '总银重'])
const CONTRACT_EXPORT_WEIGHT_NUM_FMT = 'General'

function applyContractExportWeightFormat(cell: ExcelJS.Cell, header: string) {
  if (CONTRACT_EXPORT_WEIGHT_HEADERS.has(header)) cell.numFmt = CONTRACT_EXPORT_WEIGHT_NUM_FMT
}

function setRowCell(worksheet: ExcelJS.Worksheet, rowNumber: number, columns: Map<string, number>, header: string, value: ExcelJS.CellValue) {
  const column = columns.get(header)
  if (!column) return
  const cell = worksheet.getCell(rowNumber, column)
  cell.value = value
  if (header === '工费') cell.style = { ...cell.style, numFmt: cell.numFmt && cell.numFmt !== 'General'
    ? cell.numFmt.replace(/0\.00(?!0)/g, '0.000')
    : '#,##0.000' }
  applyContractExportWeightFormat(cell, header)
}

function setSingleSilverWeightFormula(
  worksheet: ExcelJS.Worksheet,
  rowNumber: number,
  columns: Map<string, number>,
  record: ContractExportRecord,
) {
  const quantityColumn = columns.get('数量')
  const totalSilverColumn = columns.get('总银重')
  const singleSilverColumn = columns.get('单个银重')
  if (!quantityColumn || !totalSilverColumn || !singleSilverColumn) return
  const cell = worksheet.getCell(rowNumber, singleSilverColumn)
  if (
    typeof record.totalSilverWeight !== 'number' ||
    !Number.isFinite(record.totalSilverWeight) ||
    typeof record.quantity !== 'number' || !Number.isFinite(record.quantity) ||
    record.quantity === 0
  ) {
    cell.value = ''
    applyContractExportWeightFormat(cell, '单个银重')
    return
  }
  cell.value = {
    formula: `${worksheet.getCell(rowNumber, totalSilverColumn).address}/${worksheet.getCell(rowNumber, quantityColumn).address}`,
    result: record.totalSilverWeight / record.quantity,
  }
  applyContractExportWeightFormat(cell, '单个银重')
}

function ensureDataRows(worksheet: ExcelJS.Worksheet, count: number, dataRow: number, templateDataRows: number) {
  if (count < templateDataRows) worksheet.spliceRows(dataRow + count, templateDataRows - count)
  if (count > templateDataRows) {
    const sourceRow = worksheet.getRow(dataRow + templateDataRows - 1)
    const height = sourceRow.height
    preserveContractExportRowMerges(worksheet, dataRow + templateDataRows, count - templateDataRows, () => {
      worksheet.duplicateRow(dataRow + templateDataRows - 1, count - templateDataRows, true)
    })
    if (height != null) {
      for (let offset = 0; offset < count - templateDataRows; offset += 1) {
        worksheet.getRow(dataRow + templateDataRows + offset).height = height
      }
    }
  }
  return dataRow + count
}

function fillContractExportInfoRow(
  worksheet: ExcelJS.Worksheet,
  headerRow: number,
  exportedAt: Date,
  supplier: string,
  configuredDays?: number,
) {
  const dueDate = supplierDueDate(exportedAt, supplier, configuredDays)
  const value = `下单时间：${formatChinaShortDate(exportedAt)}\n最晚交期：${dueDate}\n供应商:${supplier.trim() || '未命名供应商'}`
  for (let rowNumber = 1; rowNumber < headerRow; rowNumber += 1) {
    const row = worksheet.getRow(rowNumber)
    for (let column = 1; column <= Math.max(worksheet.columnCount, 1); column += 1) {
      const cell = row.getCell(column)
      const current = cellText(cell.value)
      if (current.includes('下单时间') && current.includes('最晚交期')) {
        cell.value = value
        return
      }
    }
  }
}



async function loadImages(attachments: ContractExportImageRef[], loadImage: (attachment: ContractExportImageRef) => Promise<ContractExportImage | null>) {
  const images: LoadedImage[] = []
  for (const attachment of attachments) {
    try {
      const loaded = await loadImage(attachment)
      if (!loaded?.buffer?.length) continue
      const extension = detectImageExtension(loaded.contentType, attachment.name ?? loaded.name, loaded.buffer)
      const image = await toExcelEmbeddableImage(loaded.buffer, extension)
      if (image) images.push({ ...image, kind: attachment.kind })
    } catch {
      // A stale Feishu attachment must not block the whole export.
    }
  }
  return images
}

async function applySheetData(
  workbook: ExcelJS.Workbook,
  worksheet: ExcelJS.Worksheet,
  records: ContractExportRecord[],
  exportedAt: Date,
  loadImage: (attachment: ContractExportImageRef) => Promise<ContractExportImage | null>,
  includeImages: boolean,
) {
  const layout = templateLayout(worksheet)
  let totalRowNumber = ensureDataRows(worksheet, records.length, layout.dataRow, layout.templateDataRows)
  const columns = supplierExportHeaderColumns(worksheet, layout.headerRow)
  ensureHiddenMatchCodeColumn(worksheet, layout.headerRow, columns)
  ;(worksheet as ExcelJS.Worksheet & { _media?: unknown[] })._media = []
  fillContractExportInfoRow(worksheet, layout.headerRow, exportedAt, records[0]?.supplier ?? '', records[0]?.supplierDueDays)
  const orderDate = formatChinaDate(exportedAt)
  const quantityColumn = columns.get('数量')
  const laborFeeColumn = columns.get('工费')
  const sampleFeeColumn = columns.get(SAMPLE_FEE_EXPORT_HEADER)
  const versionFeeColumn = columns.get('版费')
  const totalColumn = columns.get('合计')
  let totalAmount: number | null = 0
  let nextRowNumber = layout.dataRow
  for (const [index, record] of records.entries()) {
    const rowNumber = nextRowNumber
    const rowDueDate = supplierDueDate(exportedAt, record.supplier, record.supplierDueDays)
    const designImages = includeImages ? await loadImages(record.cadImages, loadImage) : []
    setRowCell(worksheet, rowNumber, columns, '序号', index + 1)
    setRowCell(worksheet, rowNumber, columns, '采购单号', '')
    setRowCell(worksheet, rowNumber, columns, '下单时间', orderDate)
    setRowCell(worksheet, rowNumber, columns, '最晚交期', rowDueDate)
    setRowCell(worksheet, rowNumber, columns, '供应商', record.supplier)
    setRowCell(worksheet, rowNumber, columns, 'SKU', record.sku)
    setRowCell(worksheet, rowNumber, columns, '规格', record.productionRequirements)
    setRowCell(worksheet, rowNumber, columns, '数量', record.quantity)
    setRowCell(worksheet, rowNumber, columns, '工费', record.laborFee)
    setRowCell(worksheet, rowNumber, columns, '版费', record.versionFee)
    setRowCell(worksheet, rowNumber, columns, '银价', '')
    setRowCell(worksheet, rowNumber, columns, '石头重量', record.stoneWeight)
    setRowCell(worksheet, rowNumber, columns, '总银重', record.totalSilverWeight)
    setSingleSilverWeightFormula(worksheet, rowNumber, columns, record)
    setRowCell(worksheet, rowNumber, columns, '类型', record.orderType)
    setRowCell(worksheet, rowNumber, columns, '跟单', record.handler)
    setRowCell(worksheet, rowNumber, columns, SUPPLIER_NOTES_EXPORT_HEADER, record.quoteNotes)
    setRowCell(worksheet, rowNumber, columns, SAMPLE_FEE_EXPORT_HEADER, record.sampleFee ?? '')
    setRowCell(worksheet, rowNumber, columns, CONTRACT_EXPORT_MATCH_CODE_HEADER, record.matchCode ?? '')
    const lineAmount = supplierContractLineAmount(record)
    if (quantityColumn && laborFeeColumn && sampleFeeColumn && versionFeeColumn && totalColumn && lineAmount !== '') {
      const quantityCell = worksheet.getCell(rowNumber, quantityColumn).address
      const laborFeeCell = worksheet.getCell(rowNumber, laborFeeColumn).address
      const sampleFeeCell = worksheet.getCell(rowNumber, sampleFeeColumn).address
      const versionFeeCell = worksheet.getCell(rowNumber, versionFeeColumn).address
      worksheet.getCell(rowNumber, totalColumn).value = {
        formula: `${quantityCell}*${laborFeeCell}+N(${sampleFeeCell})+${versionFeeCell}`,
        result: lineAmount,
      }
      if (totalAmount !== null) totalAmount += lineAmount
    } else if (totalColumn) {
      worksheet.getCell(rowNumber, totalColumn).value = ''
      totalAmount = null
    }
    const rowCount = fitContractExportDataRow(worksheet, rowNumber, CONTRACT_EXPORT_BODY_FONT_SIZE)
    nextRowNumber += rowCount
    totalRowNumber += rowCount - 1
    addContractExportImages(workbook, worksheet, designImages, columns.get('图片'), rowNumber, rowCount)
  }
  const hasCompleteQuantities = records.every(record => typeof record.quantity === 'number')
  if (quantityColumn) {
    worksheet.getCell(totalRowNumber, quantityColumn).value = hasCompleteQuantities ? {
      formula: `SUM(${worksheet.getCell(layout.dataRow, quantityColumn).address}:${worksheet.getCell(totalRowNumber - 1, quantityColumn).address})`,
    } : ''
  }
  if (totalColumn) {
    worksheet.getCell(totalRowNumber, totalColumn).value = totalAmount !== null ? {
      formula: `SUM(${worksheet.getCell(layout.dataRow, totalColumn).address}:${worksheet.getCell(totalRowNumber - 1, totalColumn).address})`,
      result: totalAmount,
    } : ''
  }
  for (const header of ['银价', '石头重量', '单个银重']) setRowCell(worksheet, totalRowNumber, columns, header, '')
  const totalSilverWeightColumn = columns.get('总银重')
  const hasTotalSilverWeight = records.some((record) => record.totalSilverWeight !== '' && Number.isFinite(Number(record.totalSilverWeight)))
  if (totalSilverWeightColumn && hasCompleteQuantities && hasTotalSilverWeight) {
    const totalSilverCell = worksheet.getCell(totalRowNumber, totalSilverWeightColumn)
    totalSilverCell.value = {
      formula: `SUM(${worksheet.getCell(layout.dataRow, totalSilverWeightColumn).address}:${worksheet.getCell(totalRowNumber - 1, totalSilverWeightColumn).address})`,
      result: records.reduce((sum, record) => sum + (typeof record.totalSilverWeight === 'number' ? record.totalSilverWeight : 0), 0),
    }
    applyContractExportWeightFormat(totalSilverCell, '总银重')
  } else {
    setRowCell(worksheet, totalRowNumber, columns, '总银重', '')
  }
  const printedLastRow = findTotalRowNumber(worksheet, layout.dataRow, totalRowNumber)
  applyContractExportPrintSetup(worksheet, layout.headerRow, printedLastRow, records.length)
  applyContractExportFont(worksheet)
}

export async function createSupplierContractWorkbook(
  records: ContractExportRecord[],
  options: {
    exportedAt?: Date
    templatePath?: string
    loadImage: (attachment: ContractExportImageRef) => Promise<ContractExportImage | null>
    includeImages?: boolean
  },
) {
  if (!records.length) throw new Error('contract_export_empty')
  const templatePath = options.templatePath ?? resolveContractTemplatePath()
  if (!fs.existsSync(templatePath)) throw new Error('contract_template_missing')
  const workbook = new ExcelJS.Workbook()
  const exportedAt = options.exportedAt instanceof Date ? options.exportedAt : new Date()
  await workbook.xlsx.load(excelMediaBuffer(await fs.promises.readFile(templatePath)))
  workbook.creator = '尚达 PCM'
  workbook.created = exportedAt
  applyContractExportThemeFont(workbook)
  const groups = groupContractExportRecords(records)
  const templates = new Map(workbook.worksheets.map((sheet) => [sheet.name, sheet]))
  const usedNames = new Set<string>()
  const generatedSheets = groups.map((group) => {
    const template = templates.get('模板') || templates.get(group.templateSheetName) || workbook.worksheets[0]
    if (!template) throw new Error('contract_template_missing')
    const name = contractExportSheetName(group.supplier, group.records[0]?.material ?? group.templateSheetName, usedNames)
    return { ...group, name, template }
  })
  const keepIds = new Set<number>()
  for (const group of generatedSheets) {
    keepIds.add(cloneTemplateSheet(workbook, group.template, group.name).id)
  }
  for (const sheet of [...workbook.worksheets]) {
    if (!keepIds.has(sheet.id)) workbook.removeWorksheet(sheet.id)
  }
  for (const group of generatedSheets) {
    const worksheet = workbook.getWorksheet(group.name)
    if (!worksheet) throw new Error('contract_template_missing')
    await applySheetData(workbook, worksheet, group.records, exportedAt, options.loadImage, options.includeImages !== false)
  }
  const buffer = await workbook.xlsx.writeBuffer()
  return { buffer: Buffer.from(buffer), fileName: contractExportFileName(exportedAt) }
}
