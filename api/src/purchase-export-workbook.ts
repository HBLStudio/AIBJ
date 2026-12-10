import ExcelJS from 'exceljs'
import fs from 'node:fs'
import path from 'node:path'
import { resolveRepoRoot } from '../../shared/config.js'
import { isGoldMaterial } from '../../shared/quote-calculation.js'
import { formatChinaDate, formatChinaTimestamp } from './contract-export-dates.js'
import { addContractExportImages, type ContractExportImageKind } from './contract-export-images.js'
import { applyContractExportPrintSetup } from './contract-export-print.js'
import { fitContractExportDataRow } from './contract-export-row-height.js'
import {
  CONTRACT_EXPORT_MATCH_CODE_HEADER,
  SAMPLE_FEE_EXPORT_HEADER,
  SUPPLIER_NOTES_EXPORT_HEADER,
  cellText,
  ensureHiddenMatchCodeColumn,
  headerColumns,
  supplierExportHeaderColumns,
  templateLayout,
} from './contract-export-template.js'
import { detectImageExtension, type ContractExportImage, type ContractExportImageRef } from './contract-export-workbook.js'
import { toExcelEmbeddableImage } from './excel-export-image.js'
import { appendGoldPricingNotes } from './purchase-export-pricing.js'
import { compareContractExportSkus } from './contract-export-sku-order.js'

export type PurchaseExportRecord = {
  matchCode?: string
  material: string
  supplier: string
  followerSku: string
  followerRequirements: string
  quantity: number | ''
  silverPrice: number | ''
  laborFee: number | ''
  sampleFee?: number | ''
  handler: string
  quoteNotes: string
  cadImages: ContractExportImageRef[]
  goldWeight: number | ''
  totalGoldWeight: number | ''
  fineness: string
  goldPrice: number | ''
  chainLossToGold: number | ''
  supplementFee: number | ''
  singleTotalPrice: number | ''
}

export type PurchaseTemplateKind = '易发配件' | '金货'

export function purchaseTemplateKindForRecord(record: Pick<PurchaseExportRecord, 'supplier' | 'material'>): PurchaseTemplateKind {
  if (record.supplier.trim().includes('易发配件')) return '易发配件'
  return isGoldMaterial(record.material) ? '金货' : '易发配件'
}

export function resolvePurchaseTemplatePath() {
  return path.join(resolveRepoRoot(), 'api', 'assets', '采购导出模板.xlsx')
}

export function purchaseExportFileName(exportedAt: Date = new Date()) {
  return `供应商合同_${formatChinaTimestamp(exportedAt)}.xlsx`
}

function excelMediaBuffer(buffer: Uint8Array): NonNullable<ExcelJS.Image['buffer']> {
  return Buffer.from(buffer) as unknown as NonNullable<ExcelJS.Image['buffer']>
}

type LoadedImage = { buffer: Buffer; extension: NonNullable<ExcelJS.Image['extension']>; kind?: ContractExportImageKind }

async function loadImages(
  attachments: ContractExportImageRef[],
  loadImage: (attachment: ContractExportImageRef) => Promise<ContractExportImage | null>,
) {
  const images: LoadedImage[] = []
  for (const attachment of attachments) {
    try {
      const loaded = await loadImage(attachment)
      if (!loaded?.buffer?.length) continue
      const extension = detectImageExtension(loaded.contentType, attachment.name ?? loaded.name, loaded.buffer)
      const image = await toExcelEmbeddableImage(loaded.buffer, extension)
      if (image) images.push({ ...image, kind: attachment.kind })
    } catch {
      // A stale attachment must not block a purchase export.
    }
  }
  return images
}

function ensureDataRows(worksheet: ExcelJS.Worksheet, count: number, dataRow: number, templateDataRows: number) {
  if (count < templateDataRows) worksheet.spliceRows(dataRow + count, templateDataRows - count)
  if (count > templateDataRows) {
    const source = dataRow + templateDataRows - 1
    const height = worksheet.getRow(source).height
    worksheet.duplicateRow(source, count - templateDataRows, true)
    for (let offset = templateDataRows; offset < count; offset += 1) worksheet.getRow(dataRow + offset).height = height
  }
}

function setCell(worksheet: ExcelJS.Worksheet, rowNumber: number, columns: Map<string, number>, header: string, value: ExcelJS.CellValue) {
  const column = columns.get(header)
  if (!column) return
  const cell = worksheet.getCell(rowNumber, column)
  cell.value = value
  if (header === '工费') cell.style = { ...cell.style, numFmt: cell.numFmt && cell.numFmt !== 'General'
    ? cell.numFmt.replace(/0\.00(?!0)/g, '0.000')
    : '#,##0.000' }
}

function clearDataRow(worksheet: ExcelJS.Worksheet, rowNumber: number) {
  for (let column = 1; column <= worksheet.columnCount; column += 1) worksheet.getCell(rowNumber, column).value = null
}

function setTotalFormula(worksheet: ExcelJS.Worksheet, totalRow: number, dataRow: number, count: number, columns: Map<string, number>, header: string) {
  const column = columns.get(header)
  if (!column) return
  const first = worksheet.getCell(dataRow, column).address
  const last = worksheet.getCell(dataRow + count - 1, column).address
  worksheet.getCell(totalRow, column).value = { formula: `SUM(${first}:${last})` }
}

function setInfoRow(worksheet: ExcelJS.Worksheet, rowNumber: number, exportedAt: Date) {
  const anchor = worksheet.getCell(rowNumber, 1)
  anchor.value = `下单时间：${formatChinaDate(exportedAt)}  交货时间:`
}

function groupsByTemplate(records: PurchaseExportRecord[]) {
  const groups = new Map<PurchaseTemplateKind, PurchaseExportRecord[]>()
  for (const record of records) {
    const kind = purchaseTemplateKindForRecord(record)
    const group = groups.get(kind) ?? []
    group.push(record)
    groups.set(kind, group)
  }
  for (const group of groups.values()) {
    group.sort((left, right) => compareContractExportSkus(left.followerSku, right.followerSku))
  }
  return groups
}

async function fillSheet(
  workbook: ExcelJS.Workbook,
  worksheet: ExcelJS.Worksheet,
  kind: PurchaseTemplateKind,
  records: PurchaseExportRecord[],
  exportedAt: Date,
  loadImage: (attachment: ContractExportImageRef) => Promise<ContractExportImage | null>,
  includeImages: boolean,
) {
  const layout = templateLayout(worksheet)
  ensureDataRows(worksheet, records.length, layout.dataRow, layout.templateDataRows)
  const columns = supplierExportHeaderColumns(worksheet, layout.headerRow)
  ensureHiddenMatchCodeColumn(worksheet, layout.headerRow, columns)
  ;(worksheet as ExcelJS.Worksheet & { _media?: unknown[] })._media = []
  setInfoRow(worksheet, kind === '易发配件' ? 2 : 1, exportedAt)
  let nextRowNumber = layout.dataRow
  for (const [index, record] of records.entries()) {
    const rowNumber = nextRowNumber
    clearDataRow(worksheet, rowNumber)
    const images = includeImages ? await loadImages(record.cadImages, loadImage) : []
    setCell(worksheet, rowNumber, columns, '序号', index + 1)
    setCell(worksheet, rowNumber, columns, '采购单号', '')
    setCell(worksheet, rowNumber, columns, 'CAD图', '')
    setCell(worksheet, rowNumber, columns, 'SKU', record.followerSku)
    setCell(worksheet, rowNumber, columns, '生产要求', record.followerRequirements)
    if (kind === '易发配件') {
      setCell(worksheet, rowNumber, columns, '银价', record.silverPrice)
      setCell(worksheet, rowNumber, columns, '数量', record.quantity)
      setCell(worksheet, rowNumber, columns, '工费', record.laborFee)
      setCell(worksheet, rowNumber, columns, '跟单员', record.handler)
      setCell(worksheet, rowNumber, columns, SUPPLIER_NOTES_EXPORT_HEADER, record.quoteNotes)
    } else {
      setCell(worksheet, rowNumber, columns, '数量', record.quantity)
      setCell(worksheet, rowNumber, columns, '金重（g）', record.goldWeight)
      setCell(worksheet, rowNumber, columns, '总金重（g）', record.totalGoldWeight)
      setCell(worksheet, rowNumber, columns, '成色', record.fineness)
      setCell(worksheet, rowNumber, columns, '金价', record.goldPrice)
      setCell(worksheet, rowNumber, columns, '工费', record.laborFee)
      setCell(worksheet, rowNumber, columns, '连耗折足', record.chainLossToGold)
      setCell(worksheet, rowNumber, columns, '补口费', record.supplementFee)
      setCell(worksheet, rowNumber, columns, '单款总价', record.singleTotalPrice)
    }
    setCell(worksheet, rowNumber, columns, SAMPLE_FEE_EXPORT_HEADER, record.sampleFee ?? '')
    setCell(worksheet, rowNumber, columns, CONTRACT_EXPORT_MATCH_CODE_HEADER, record.matchCode ?? '')
    const rowCount = fitContractExportDataRow(worksheet, rowNumber)
    nextRowNumber += rowCount
    addContractExportImages(workbook, worksheet, images, columns.get('CAD图'), rowNumber, rowCount)
  }
  const totalRow = nextRowNumber
  const dataRowCount = totalRow - layout.dataRow
  const hasCompleteQuantities = records.every(record => typeof record.quantity === 'number')
  for (const header of kind === '金货' ? ['数量', '总金重（g）'] : ['数量']) {
    if (hasCompleteQuantities) setTotalFormula(worksheet, totalRow, layout.dataRow, dataRowCount, columns, header)
    else setCell(worksheet, totalRow, columns, header, '')
  }
  if (kind === '金货') {
    setTotalFormula(worksheet, totalRow, layout.dataRow, dataRowCount, columns, '单款总价')
  }
  const lastRow = kind === '金货' ? appendGoldPricingNotes(worksheet, records, totalRow, columns) : totalRow
  applyContractExportPrintSetup(worksheet, layout.headerRow, lastRow, records.length)
  if (lastRow > totalRow) {
    // Let notes flow onto additional pages instead of shrinking a long unresolved-items list.
    worksheet.pageSetup.fitToHeight = 0
  }
}

export async function createPurchaseWorkbook(
  records: PurchaseExportRecord[],
  options: {
    exportedAt?: Date
    templatePath?: string
    loadImage: (attachment: ContractExportImageRef) => Promise<ContractExportImage | null>
    includeImages?: boolean
  },
) {
  if (!records.length) throw new Error('contract_export_empty')
  const templatePath = options.templatePath ?? resolvePurchaseTemplatePath()
  if (!fs.existsSync(templatePath)) throw new Error('purchase_template_missing')
  const workbook = new ExcelJS.Workbook()
  const exportedAt = options.exportedAt instanceof Date ? options.exportedAt : new Date()
  await workbook.xlsx.load(excelMediaBuffer(await fs.promises.readFile(templatePath)))
  const groups = groupsByTemplate(records)
  for (const worksheet of [...workbook.worksheets]) {
    if (!groups.has(worksheet.name as PurchaseTemplateKind)) workbook.removeWorksheet(worksheet.id)
  }
  for (const [kind, group] of groups) {
    const worksheet = workbook.getWorksheet(kind)
    if (!worksheet) throw new Error('purchase_template_missing')
    await fillSheet(workbook, worksheet, kind, group, exportedAt, options.loadImage, options.includeImages !== false)
  }
  const buffer = await workbook.xlsx.writeBuffer()
  return { buffer: Buffer.from(buffer), fileName: purchaseExportFileName(exportedAt) }
}

export function purchaseTemplateHeaders(worksheet: ExcelJS.Worksheet) {
  const layout = templateLayout(worksheet)
  return [...headerColumns(worksheet, layout.headerRow).keys()].filter((header) => cellText(header))
}
