import { readSheet } from 'read-excel-file/browser'
import { excelDraftImageAt, loadExcelSheetImages } from './quoteImportCore'
import type { DraftImage } from './quoteImport'
import { MAX_EXCEL_IMPORT_BYTES, excelImportFileTooLargeMessage } from '../../shared/upload-limits'

export const MANUAL_PRODUCTION_ORDER_TEMPLATE = '/手工生产单导入模板.xlsx'
const MAX_ROWS = 100
const HEADERS = ['马帮单号', 'SKU', '订单类型', '紧急程度', '下单数量', '预计大货数量', '售价（RMB）', '收取客户的版费（RMB）', '生产要求', '报价明细', '备注', '产品图片']
export type ManualProductionOrderRow = {
  rowNumber: number; idempotencyKey: string; image: DraftImage; mabangOrder: string; sku: string
  orderType: '样品' | '大货'; urgency: '紧急' | '正常交期'; orderQuantity: string; expectedQuantity: string
  salePrice: string; saleCurrency: string; customerVersionFee: string; productionRequirements: string; quoteDetails: string; remark: string
}
function text(value: unknown) { return value == null ? '' : String(value).trim() }
function validNumber(value: string) { return !value || (/^\d+(?:\.\d+)?$/.test(value) && Number.isFinite(Number(value))) }

export async function parseManualProductionOrders(file: File): Promise<ManualProductionOrderRow[]> {
  if (!file.name.toLowerCase().endsWith('.xlsx')) throw new Error('仅支持 .xlsx 文件。')
  if (file.size > MAX_EXCEL_IMPORT_BYTES) throw new Error(excelImportFileTooLargeMessage())
  const buffer = await file.arrayBuffer()
  const rows = await readSheet(buffer)
  if (!rows.length) throw new Error('Excel 中没有可读取的工作表。')
  const headers = (rows[0] ?? []).map((cell) => text(cell) === '马帮订单' ? '马帮单号' : text(cell))
  const indexes = HEADERS.map((header) => headers.indexOf(header))
  const missing = HEADERS.filter((_, index) => indexes[index] < 0)
  if (missing.length) throw new Error(`模板缺少列：${missing.join('、')}`)
  const dataRows = rows.slice(1)
  const populated = dataRows.filter((row) => row.some((cell) => text(cell)))
  if (populated.length > MAX_ROWS) throw new Error(`一次最多导入 ${MAX_ROWS} 行生产单。`)
  const images = await loadExcelSheetImages(buffer)
  const orders: ManualProductionOrderRow[] = []
  const errors: string[] = []
  for (const [offset, row] of dataRows.entries()) {
    if (!row.some((cell) => text(cell))) continue
    const rowNumber = offset + 2
    const value = (name: string) => text(row[indexes[HEADERS.indexOf(name)]])
    const orderType = value('订单类型')
    const urgency = value('紧急程度')
    const sku = value('SKU')
    const orderQuantity = value('下单数量')
    const productionRequirements = value('生产要求')
    const image = await excelDraftImageAt(images, offset + 1, indexes[HEADERS.indexOf('产品图片')], value('产品图片'))
    const problems: string[] = []
    if (!sku) problems.push('缺少 SKU')
    if (!['样品', '大货'].includes(orderType)) problems.push('订单类型须为样品或大货')
    if (!['紧急', '正常交期'].includes(urgency)) problems.push('紧急程度须为紧急或正常交期')
    if (!orderQuantity || !validNumber(orderQuantity)) problems.push('下单数量须为非负数值')
    for (const field of ['预计大货数量', '售价（RMB）', '收取客户的版费（RMB）']) if (!validNumber(value(field))) problems.push(`${field}须为非负数值`)
    if (!productionRequirements) problems.push('缺少生产要求')
    if (!image) problems.push('产品图片列需嵌入图片')
    if (problems.length) { errors.push(`第 ${rowNumber} 行：${problems.join('；')}`); continue }
    orders.push({ rowNumber, idempotencyKey: globalThis.crypto.randomUUID(), image: image!, mabangOrder: value('马帮单号'), sku, orderType: orderType as '样品' | '大货', urgency: urgency as '紧急' | '正常交期', orderQuantity, expectedQuantity: value('预计大货数量'), salePrice: value('售价（RMB）'), saleCurrency: 'CNY', customerVersionFee: value('收取客户的版费（RMB）'), productionRequirements, quoteDetails: value('报价明细'), remark: value('备注') })
  }
  if (errors.length) throw new Error(errors.slice(0, 10).join('\n') + (errors.length > 10 ? `\n另有 ${errors.length - 10} 行有错误。` : ''))
  if (!orders.length) throw new Error('Excel 中没有可导入的生产单。')
  return orders
}
