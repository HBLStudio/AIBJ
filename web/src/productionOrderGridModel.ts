import type { ProductionOrderFile, ProductionOrderInput } from './ProductionOrderDialog'
import { MATERIAL_OPTIONS, STYLE_OPTIONS } from '../../shared/quote-product-options'

export type GridRow = ProductionOrderInput & { rowId: string; idempotencyKey: string; result?: string; ok?: boolean }
export type GridField = 'sku' | 'style' | 'material' | 'orderType' | 'urgency' | 'orderQuantity' | 'expectedQuantity' | 'mabangOrder' | 'salePrice' | 'customerVersionFee' | 'productionRequirements' | 'quoteDetails' | 'remark'
export type GridColumn = { key: GridField; label: string; width: string; multiline?: boolean; options?: string[] }
export const GRID_MAX_ROWS = 100
export const gridColumns: GridColumn[] = [
  { key: 'sku', label: 'SKU', width: 'w-36' },
  { key: 'orderType', label: '订单类型', width: 'w-24', options: ['样品', '大货'] },
  { key: 'urgency', label: '紧急程度', width: 'w-28', options: ['紧急', '正常交期'] },
  { key: 'orderQuantity', label: '下单数量', width: 'w-24' },
  { key: 'style', label: '款式', width: 'w-40', options: [...STYLE_OPTIONS] },
  { key: 'material', label: '材质', width: 'w-28', options: [...MATERIAL_OPTIONS] },
  { key: 'expectedQuantity', label: '预计大货数量', width: 'w-28' },
  { key: 'mabangOrder', label: '马帮订单', width: 'w-32' },
  { key: 'salePrice', label: '售价', width: 'w-24' },
  { key: 'customerVersionFee', label: '客户版费', width: 'w-24' },
  { key: 'productionRequirements', label: '生产要求', width: 'w-48', multiline: true },
  { key: 'quoteDetails', label: '报价明细', width: 'w-40', multiline: true },
  { key: 'remark', label: '备注', width: 'w-40', multiline: true },
]
export const gridAttachmentColumns = [
  { slot: 'productImages', label: '产品图', accept: 'image/*' },
  { slot: 'customerLogos', label: '客户 Logo', accept: 'image/*' },
  { slot: 'dxfFiles', label: 'DXF', accept: '.dxf' },
] as const
export const requiredGridFields = new Set<GridField>(['sku', 'orderType', 'urgency', 'orderQuantity', 'style', 'material', 'productionRequirements'])

export const newGridRow = (): GridRow => ({
  rowId: globalThis.crypto.randomUUID(), idempotencyKey: globalThis.crypto.randomUUID(),
  mabangOrder: '', sku: '', style: '', material: '', productionRequirements: '', orderType: [], urgency: '', orderQuantity: '',
  expectedQuantity: '', salePrice: '', customerVersionFee: '', quoteDetails: '', remark: '', attachments: [],
})

export function gridCellValue(row: GridRow, key: GridField): string {
  return key === 'orderType' ? row.orderType[0] ?? '' : row[key] ?? ''
}

export function updateGridCell(row: GridRow, key: GridField, value: string): GridRow {
  if (row.ok) return row
  return { ...row, [key]: key === 'orderType' ? (value ? [value] : []) : value, result: undefined }
}

// Excel quotes cells containing tabs/newlines and doubles embedded quotes.
export function parseGridClipboard(text: string): string[][] {
  const rows: string[][] = []
  let cells: string[] = [], value = '', quoted = false
  const input = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  for (let index = 0; index < input.length; index++) {
    const char = input[index]
    if (char === '"' && (quoted || value === '')) {
      if (quoted && input[index + 1] === '"') { value += '"'; index++ }
      else quoted = !quoted
    } else if (!quoted && (char === '\t' || char === '\n')) {
      cells.push(value); value = ''
      if (char === '\n') { rows.push(cells); cells = [] }
    } else value += char
  }
  cells.push(value); rows.push(cells)
  while (rows.length > 1 && rows.at(-1)?.every((cell) => cell === '')) rows.pop()
  return rows
}

const headerAliases: Record<string, string> = {
  '业务SKU': 'sku', '马帮单号': 'mabangOrder', '售价（RMB）': 'salePrice',
  '收取客户的版费（RMB）': 'customerVersionFee', '客户Logo': 'customerLogos',
  '产品图片': 'productImages', '镭射DXF': 'dxfFiles',
}
const GRID_COLUMN_ORDER_KEY = 'aibj.productionOrderGrid.columnOrder.v1'

export function orderedGridColumns(columnOrder: string[] = []): GridColumn[] {
  const byKey = new Map(gridColumns.map((column) => [column.key, column]))
  const seen = new Set<GridField>(['sku'])
  const ordered = columnOrder.flatMap((key) => {
    const column = byKey.get(key as GridField)
    if (!column || seen.has(column.key)) return []
    seen.add(column.key)
    return [column]
  })
  return [gridColumns[0]!, ...ordered, ...gridColumns.filter((column) => column.key !== 'sku' && !seen.has(column.key))]
}

export function reorderGridColumn(columnOrder: string[], source: GridField, target: GridField, after: boolean): string[] {
  if (source === 'sku' || target === 'sku' || source === target) return orderedGridColumns(columnOrder).map((column) => column.key)
  const next = orderedGridColumns(columnOrder).map((column) => column.key).filter((key) => key !== source)
  const targetIndex = next.indexOf(target)
  if (targetIndex < 0) return next
  next.splice(targetIndex + (after ? 1 : 0), 0, source)
  return next
}

export function readGridColumnOrder(): string[] {
  try {
    return orderedGridColumns(JSON.parse(window.localStorage.getItem(GRID_COLUMN_ORDER_KEY) ?? '[]')).map((column) => column.key)
  } catch {
    return gridColumns.map((column) => column.key)
  }
}

export function writeGridColumnOrder(columnOrder: string[]) {
  try {
    window.localStorage.setItem(GRID_COLUMN_ORDER_KEY, JSON.stringify(orderedGridColumns(columnOrder).map((column) => column.key)))
  } catch {
    // Keep the current in-memory order when browser storage is unavailable.
  }
}
function headerKey(value: string) {
  const label = value.replace(/[\s*]/g, '')
  return headerAliases[label] ?? gridColumns.find((col) => col.label === label)?.key
    ?? gridAttachmentColumns.find((col) => col.label.replace(/\s/g, '') === label)?.slot
}

export function pasteGridCells(rows: GridRow[], startRow: number, startColumn: number, cells: string[][], columnOrder?: string[]): GridRow[] {
  const headers = cells[0]?.map(headerKey) ?? []
  const hasHeaders = headers.length > 1 && headers.every(Boolean) && new Set(headers).size === headers.length
  const data = hasHeaders ? cells.slice(1) : cells
  if (!data.length) return rows
  if (startRow + data.length > GRID_MAX_ROWS) throw new Error('粘贴后超过 100 行，请减少粘贴范围。')
  const visibleKeys = [...orderedGridColumns(columnOrder).map((column) => column.key), ...gridAttachmentColumns.map((column) => column.slot)]
  if (data.some((line) => !hasHeaders && startColumn + line.length > visibleKeys.length)) throw new Error('粘贴列数超出表格，请从正确的起始单元格粘贴。')
  const next = [...rows]
  while (next.length < startRow + data.length) next.push(newGridRow())
  data.forEach((line, offset) => {
    const rowIndex = startRow + offset
    if (next[rowIndex].ok) throw new Error('粘贴范围包含已创建的行，请选择未创建的行。')
    line.forEach((value, column) => {
      const key = hasHeaders ? headers[column] : visibleKeys[startColumn + column]
      if (!key) throw new Error('粘贴数据列数与表头不一致。')
      const field = gridColumns.find((col) => col.key === key)
      if (!field) {
        if (value.trim()) throw new Error('附件名称不能代替文件，请在附件单元格粘贴或拖入实际图片 / DXF 文件。')
        return
      }
      const normalized = field.options ? value.trim() : value
      if (normalized && field.options && !field.options.includes(normalized)) throw new Error(`第 ${rowIndex + 1} 行${field.label}须为${field.options.join('或')}。`)
      next[rowIndex] = updateGridCell(next[rowIndex], field.key, normalized)
    })
  })
  return next
}

export function validateGridAttachments(attachments: ProductionOrderFile[]) {
  for (const { slot, file } of attachments) {
    if (slot === 'dxfFiles' && !/\.dxf$/i.test(file.name)) throw new Error('镭射 DXF 只支持 .dxf 文件。')
    if (slot !== 'dxfFiles' && !file.type.startsWith('image/')) throw new Error('产品图片和客户 Logo 仅支持图片文件。')
    if (!file.size) throw new Error(`文件“${file.name}”为空，请重新选择。`)
  }
  if (gridAttachmentColumns.some(({ slot }) => attachments.filter((item) => item.slot === slot).length > 10)) throw new Error('每行每类附件最多 10 个。')
  if (attachments.reduce((size, item) => size + item.file.size, 0) > 16 * 1024 * 1024) throw new Error('每行附件总大小不能超过 16MB。')
}

export function fillGridDown(rows: GridRow[], sourceRow: number, endRow: number, column: number, columnOrder?: string[]): GridRow[] {
  if (endRow <= sourceRow) return rows
  const source = rows[sourceRow]
  if (source.ok) return rows
  const fields = orderedGridColumns(columnOrder)
  const field = fields[column]
  const attachment = gridAttachmentColumns[column - fields.length]
  return rows.map((row, index) => {
    if (index <= sourceRow || index > endRow) return row
    if (row.ok) throw new Error('填充范围包含已创建的行，请缩小范围。')
    if (field) return updateGridCell(row, field.key, gridCellValue(source, field.key))
    if (!attachment) return row
    const attachments = [...(row.attachments ?? []).filter((item) => item.slot !== attachment.slot),
      ...(source.attachments ?? []).filter((item) => item.slot === attachment.slot)]
    validateGridAttachments(attachments)
    return { ...row, attachments, result: undefined }
  })
}
