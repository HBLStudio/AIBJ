import { readSheet } from 'read-excel-file/browser'
import { normalizeCadImageHeader } from './cadImageHeader'
import type { ExcelProductionOrderOrigin } from '../../shared/labor-actions'
import { MAX_EXCEL_IMPORT_BYTES, excelImportFileTooLargeMessage } from '../../shared/upload-limits'
import { excelDraftImageAt, loadExcelSheetImages } from './quoteImportCore'
import type { DraftImage } from './quoteImport'
import { STYLE_OPTIONS } from '../../shared/quote-product-options'

export type { ExcelProductionOrderOrigin }

export const MAX_DESIGN_DEV_IMPORT_ORDERS = 100
export const MAX_DESIGN_DEV_ORDER_IMAGES = 10
export const DESIGN_DEV_TEMPLATE_FILE_NAME = '设计开发生产单模板.xlsx'
export const DESIGN_DEV_TEMPLATE_PATH = '/设计开发生产单模板.xlsx?v=20261110-order-type'
export const QUOTER_TEMPLATE_FILE_NAME = '报价员生产单模板.xlsx'
export const QUOTER_TEMPLATE_PATH = '/报价员生产单模板.xlsx?v=20261202'

export type ImportedDesignDevOrder = {
  id: string
  origin: ExcelProductionOrderOrigin
  sku: string
  orderType?: string
  style: string
  productionRequirements: string
  supplier: string
  orderQuantity: string
  unitPrice: string
  remark: string
  gramWeight: string
  castingWeight: string
  images: DraftImage[]
  packagingImages: DraftImage[]
  cadImages: DraftImage[]
  sourceLabel: string
}

function cellText(value: unknown): string {
  if (value == null) return ''
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  return String(value).trim()
}

function headerIndex(headers: string[], name: string) {
  return headers.findIndex((header) => header === name)
}

function numericCellText(value: unknown, rowNumber: number, label: string, warnings: string[]) {
  const text = cellText(value)
  if (!text) return ''
  const match = text.match(/\d+(?:\.\d+)?/)
  if (!match) {
    warnings.push(`第${rowNumber}行${label}不是有效数值，已忽略。`)
    return ''
  }
  return match[0]
}

async function collectImages(
  values: unknown[],
  headers: string[],
  columns: number[],
  sheetImages: Awaited<ReturnType<typeof loadExcelSheetImages>>,
  rowOffset: number,
  rowNumber: number,
  idPrefix: string,
  warnings: string[],
): Promise<DraftImage[]> {
  const images: DraftImage[] = []
  for (const index of columns) {
    const value = cellText(values[index])
    const image = await excelDraftImageAt(sheetImages, rowOffset + 1, index, value)
    if (image) images.push({ ...image, id: `${idPrefix}-${rowNumber}-${index}` })
    else if (value) warnings.push(`第${rowNumber}行${headers[index] || '图片'}不是可预览的图片文件或 URL，已跳过该图。`)
  }
  if (images.length > MAX_DESIGN_DEV_ORDER_IMAGES) {
    warnings.push(`第${rowNumber}行图片超过 ${MAX_DESIGN_DEV_ORDER_IMAGES} 张，已只保留前 ${MAX_DESIGN_DEV_ORDER_IMAGES} 张。`)
    images.splice(MAX_DESIGN_DEV_ORDER_IMAGES)
  }
  return images
}

export function detectExcelProductionOrderOrigin(headers: string[]): ExcelProductionOrderOrigin | null {
  const skuIndex = headerIndex(headers, 'SKU')
  if (skuIndex < 0) return null
  const hasProductImage = headerIndex(headers, '图片') >= 0
  const hasQuoterColumns = headers.some((header) => normalizeCadImageHeader(header) === 'CAD图')
    || headerIndex(headers, '确认工费') >= 0
    || headerIndex(headers, '下单数量') >= 0
  if (hasProductImage && !hasQuoterColumns) return 'design_dev'
  if (hasQuoterColumns && !hasProductImage) return 'quoter'
  if (hasProductImage) return 'design_dev'
  return null
}

export async function parseDesignDevOrdersBuffer(
  fileName: string,
  buffer: ArrayBuffer,
  options: { warnOrderType?: boolean } = {},
): Promise<{ orders: ImportedDesignDevOrder[]; warnings: string[] }> {
  const extension = fileName.toLowerCase().split('.').pop()
  if (extension !== 'xlsx') throw new Error('仅支持 .xlsx 文件。请先将旧 .xls 文件另存为 .xlsx。')
  if (buffer.byteLength > MAX_EXCEL_IMPORT_BYTES) throw new Error(excelImportFileTooLargeMessage())
  const rows = await readSheet(buffer)
  if (!rows.length) throw new Error('Excel 中没有可读取的工作表。')
  const headers = (rows[0] ?? []).map((value: unknown) => normalizeCadImageHeader(cellText(value)))
  const origin = detectExcelProductionOrderOrigin(headers)
  const skuIndex = headerIndex(headers, 'SKU')
  if (!origin || skuIndex < 0) throw new Error('未找到模板所需列。请使用设计开发或报价员生产单模板。')
  const imageIndex = headerIndex(headers, '图片')
  const packagingIndex = headerIndex(headers, '包装')
  const cadIndex = headerIndex(headers, 'CAD图')
  const requirementsIndex = headerIndex(headers, '生产要求')
  const styleIndex = headerIndex(headers, '款式')
  const orderTypeIndex = headerIndex(headers, '订单类型')
  const supplierIndex = headerIndex(headers, '供应商')
  const quantityIndex = origin === 'quoter' ? headerIndex(headers, '下单数量') : headerIndex(headers, '数量')
  const unitPriceIndex = origin === 'quoter'
    ? headerIndex(headers, '确认工费')
    : headers.findIndex((header) => header.startsWith('单价'))
  const supplierRemarkIndex = headerIndex(headers, '供应商备注')
  const remarkIndex = supplierRemarkIndex >= 0 ? supplierRemarkIndex : headerIndex(headers, '备注')
  const gramWeightIndex = headerIndex(headers, '克重')
  const castingWeightIndex = headerIndex(headers, '倒模重量')
  const dataRows = rows.slice(1)
  const filledRows = dataRows.filter((row: unknown[]) => row.some((value) => cellText(value)))
  if (filledRows.length > MAX_DESIGN_DEV_IMPORT_ORDERS) throw new Error(`Excel 最多支持 ${MAX_DESIGN_DEV_IMPORT_ORDERS} 行生产单。`)
  const sheetImages = await loadExcelSheetImages(buffer)
  const warnings: string[] = []
  const orders: ImportedDesignDevOrder[] = []
  const productImageColumns = imageIndex >= 0 ? [imageIndex] : []
  const packagingImageColumns = packagingIndex >= 0 ? [packagingIndex] : []
  const cadColumns = cadIndex >= 0 ? [cadIndex] : []
  for (const [rowOffset, row] of dataRows.entries()) {
    const values = row as unknown[]
    if (!values.some((value) => cellText(value))) continue
    const rowNumber = rowOffset + 2
    const sku = cellText(values[skuIndex])
    if (!sku) {
      warnings.push(`第${rowNumber}行缺少 SKU，已跳过。`)
      continue
    }
    const images = await collectImages(values, headers, productImageColumns, sheetImages, rowOffset, rowNumber, origin, warnings)
    const packagingImages = await collectImages(values, headers, packagingImageColumns, sheetImages, rowOffset, rowNumber, `${origin}-packaging`, warnings)
    const cadImages = await collectImages(values, headers, cadColumns, sheetImages, rowOffset, rowNumber, `${origin}-cad`, warnings)
    if (origin === 'design_dev' && !images.length && !packagingImages.length) {
      warnings.push(`第${rowNumber}行没有产品图或包装图，已跳过。`)
      continue
    }
    const rawOrderType = orderTypeIndex >= 0 ? cellText(values[orderTypeIndex]) : ''
    const orderType = rawOrderType === '样品' || rawOrderType === '大货' ? rawOrderType : ''
    if (origin === 'design_dev' && !orderType && options.warnOrderType !== false) {
      warnings.push(`第${rowNumber}行订单类型${rawOrderType ? '无效' : '未填写'}，已保留该行，请在表格中选择「样品」或「大货」后提交。`)
    }
    orders.push({
      id: `${origin}-${rowNumber}-${Date.now()}`,
      origin,
      sku,
      ...(origin === 'design_dev' ? { orderType } : {}),
      style: styleIndex >= 0 ? STYLE_OPTIONS.includes(cellText(values[styleIndex]) as (typeof STYLE_OPTIONS)[number]) ? cellText(values[styleIndex]) : '' : '',
      productionRequirements: requirementsIndex >= 0 ? cellText(values[requirementsIndex]) : '',
      supplier: supplierIndex >= 0 ? cellText(values[supplierIndex]) : '',
      orderQuantity: quantityIndex >= 0 ? cellText(values[quantityIndex]) : '',
      unitPrice: unitPriceIndex >= 0 ? cellText(values[unitPriceIndex]) : '',
      remark: remarkIndex >= 0 ? cellText(values[remarkIndex]) : '',
      gramWeight: gramWeightIndex >= 0 ? cellText(values[gramWeightIndex]) : '',
      castingWeight: castingWeightIndex >= 0 ? numericCellText(values[castingWeightIndex], rowNumber, '倒模重量', warnings) : '',
      images,
      packagingImages,
      cadImages,
      sourceLabel: `Sheet1 · 第 ${rowNumber} 行`,
    })
  }
  if (!orders.length) throw new Error(warnings.length ? `Excel 中没有可导入的生产单。${warnings[0]}` : 'Excel 中没有可导入的生产单。')
  return { orders, warnings }
}
