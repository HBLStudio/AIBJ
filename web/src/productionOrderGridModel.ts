import type { ProductionOrderFile, ProductionOrderInput } from './ProductionOrderDialog'
import { MATERIAL_OPTIONS, STYLE_OPTIONS } from '../../shared/quote-product-options'
import { DEFAULT_SALE_CURRENCY, SALE_CURRENCIES } from '../../shared/currencies'
import type { ProductionCreationRole } from '../../shared/production-creation-role'
import { PRODUCTION_ORDER_TYPES } from '../../shared/production-order-workflow'
import { normalizeCadImageHeader } from './cadImageHeader'

export type GridRow = Omit<ProductionOrderInput, 'needsCadConfirmation' | 'needsProductImages' | 'needsMold'> & { needsCadConfirmation: boolean | null; needsProductImages: boolean | null; needsMold: boolean | null; importedTotal: string; supplier: string; supplierUnitPrice: string; confirmedLaborFee: string; supplierNote: string; gramWeight: string; castingWeight: string; rowId: string; idempotencyKey: string; result?: string; resultField?: string; ok?: boolean }
export type GridField = 'importedTotal' | 'supplier' | 'supplierUnitPrice' | 'confirmedLaborFee' | 'supplierNote' | 'gramWeight' | 'castingWeight' | 'sku' | 'handlerId' | 'style' | 'material' | 'orderType' | 'needsCadConfirmation' | 'needsProductImages' | 'needsMold' | 'urgency' | 'orderQuantity' | 'expectedQuantity' | 'mabangOrder' | 'salePrice' | 'saleCurrency' | 'customerVersionFee' | 'productionRequirements' | 'quoteDetails' | 'remark'
export type GridColumn = { key: GridField; label: string; width: string; multiline?: boolean; options?: string[] }
export type ProductionGridHandler = { unionId: string; name: string; avatarUrl?: string | null }
export const GRID_MAX_ROWS = 100
export const PRODUCTION_GRID_TEMPLATE = '生产单表格导入模板.xlsx'
export const gridColumns: GridColumn[] = [
  { key: 'sku', label: '业务SKU', width: 'w-36' },
  { key: 'orderType', label: '订单类型', width: 'w-24', options: ['样品', '大货'] },
  { key: 'needsCadConfirmation', label: '需确认CAD图', width: 'w-36', options: ['是', '否'] },
  { key: 'needsProductImages', label: '需产品影像', width: 'w-36', options: ['是', '否'] },
  { key: 'needsMold', label: '需确认版种', width: 'w-32', options: ['是', '否'] },
  { key: 'urgency', label: '紧急程度', width: 'w-28', options: ['紧急', '正常交期'] },
  { key: 'orderQuantity', label: '下单数量', width: 'w-24' },
  { key: 'style', label: '款式', width: 'w-40', options: [...STYLE_OPTIONS] },
  { key: 'material', label: '材质', width: 'w-28', options: [...MATERIAL_OPTIONS] },
  { key: 'expectedQuantity', label: '预计大货数量', width: 'w-28' },
  { key: 'mabangOrder', label: '马帮单号', width: 'w-32' },
  { key: 'salePrice', label: '客户售价', width: 'w-24' },
  { key: 'saleCurrency', label: '售价币种', width: 'w-24', options: [...SALE_CURRENCIES] },
  { key: 'customerVersionFee', label: '客户版费', width: 'w-24' },
  { key: 'productionRequirements', label: '生产要求', width: 'w-48', multiline: true },
  { key: 'quoteDetails', label: '报价明细', width: 'w-40', multiline: true },
  { key: 'remark', label: '业务备注', width: 'w-40', multiline: true },
  { key: 'handlerId', label: '跟单员', width: 'w-32' },
]
export const gridAttachmentColumns = [
  { slot: 'productImages', label: '产品图', accept: 'image/*' },
  { slot: 'customerLogos', label: 'LOGO图', accept: 'image/*' },
  { slot: 'dxfFiles', label: 'DXF图纸', accept: undefined },
] as const
export const laborGridColumns: GridColumn[] = [
  { key: 'importedTotal', label: '旧表参考合计', width: 'w-28' },
  { key: 'supplier', label: '供应商', width: 'w-36' },
  { key: 'supplierUnitPrice', label: '供应商参考价', width: 'w-28' },
  { key: 'confirmedLaborFee', label: '核定工费', width: 'w-24' },
  { key: 'supplierNote', label: '供应商备注', width: 'w-40', multiline: true },
  { key: 'gramWeight', label: '克重', width: 'w-24' },
  { key: 'castingWeight', label: '倒模重量', width: 'w-24' },
]
export const allGridColumns = [...gridColumns, ...laborGridColumns]
export const allGridAttachmentColumns = [
  ...gridAttachmentColumns,
  { slot: 'packagingImages', label: '包装图', accept: 'image/*' },
  { slot: 'cadImages', label: 'CAD图', accept: 'image/*' },
] as const
export function creationGridColumns(role: ProductionCreationRole = 'sales'): GridColumn[] {
  if (role === 'sales') return gridColumns.map((column) => column.key === 'orderType' ? { ...column, options: [...PRODUCTION_ORDER_TYPES] } : column)
  const common = gridColumns.filter(({ key }) => ['sku', 'orderType', 'needsMold', 'urgency', 'orderQuantity', 'style', 'material', 'productionRequirements'].includes(key))
    .map((column) => column.key === 'sku' ? { ...column, label: 'SKU' } : column)
  const extras = role === 'design_dev' ? ['supplier', 'supplierUnitPrice', 'gramWeight', 'supplierNote', 'importedTotal'] : ['supplier', 'confirmedLaborFee', 'castingWeight']
  return [...common, ...laborGridColumns.filter(({ key }) => extras.includes(key)), ...(role === 'quoter' ? gridColumns.filter(({ key }) => key === 'remark') : [])]
}
export function creationGridAttachmentColumns(role: ProductionCreationRole = 'sales') {
  const slots = role === 'sales' ? ['productImages', 'customerLogos', 'dxfFiles'] : role === 'design_dev' ? ['productImages', 'packagingImages'] : ['productImages', 'cadImages']
  return allGridAttachmentColumns.filter(({ slot }) => slots.includes(slot))
}
export type GridDisplayColumn = GridColumn | (typeof allGridAttachmentColumns)[number]
export const gridColumnId = (column: GridDisplayColumn) => 'key' in column ? column.key : column.slot
const salesDefaultDisplayOrder = [
  'sku', 'productionRequirements', 'mabangOrder', 'quoteDetails', 'productImages', 'customerLogos', 'dxfFiles', 'handlerId',
  'style', 'material', 'orderType', 'urgency', 'needsMold', 'needsCadConfirmation', 'needsProductImages', 'orderQuantity', 'expectedQuantity',
  'salePrice', 'saleCurrency', 'customerVersionFee', 'remark',
] as const

export function creationGridDisplayColumns(role: ProductionCreationRole = 'sales', order?: unknown): GridDisplayColumn[] {
  const fields = creationGridColumns(role).map((column) => role === 'sales' && column.key === 'productionRequirements'
    ? { ...column, label: '业务生产要求' } : column)
  const columns: GridDisplayColumn[] = [...fields, ...creationGridAttachmentColumns(role)]
  const columnsById = new Map(columns.map((column) => [gridColumnId(column) as string, column]))
  const defaults = role === 'sales'
    ? salesDefaultDisplayOrder.flatMap((id) => { const column = columnsById.get(id); return column ? [column] : [] })
    : columns
  if (!Array.isArray(order)) return defaults
  const byId = new Map(defaults.map((column) => [gridColumnId(column) as string, column]))
  const result: GridDisplayColumn[] = []
  for (const id of order) {
    const column = typeof id === 'string' ? byId.get(id) : undefined
    if (column) { result.push(column); byId.delete(id) }
  }
  const ordered = [...result, ...byId.values()]
  return ordered
}
export const requiredGridFields = new Set<GridField>(['orderType', 'needsCadConfirmation', 'needsProductImages', 'needsMold', 'urgency', 'orderQuantity', 'style', 'material', 'productionRequirements'])

export const newGridRow = (): GridRow => ({
  rowId: globalThis.crypto.randomUUID(), idempotencyKey: globalThis.crypto.randomUUID(),
  importedTotal: '', supplier: '', supplierUnitPrice: '', confirmedLaborFee: '', supplierNote: '', gramWeight: '', castingWeight: '', handlerId: '', mabangOrder: '', sku: '', style: '', material: '', productionRequirements: '', orderType: [], needsCadConfirmation: null, needsProductImages: null, needsMold: null, urgency: '', orderQuantity: '',
  expectedQuantity: '', salePrice: '', saleCurrency: DEFAULT_SALE_CURRENCY, customerVersionFee: '', quoteDetails: '', remark: '', attachments: [],
})

export function gridCellValue(row: GridRow, key: GridField): string {
  if (key === 'orderType') return row.orderType[0] ?? ''
  if (key === 'needsCadConfirmation') return row.needsCadConfirmation === null ? '' : row.needsCadConfirmation ? '是' : '否'
  if (key === 'needsProductImages') return row.needsProductImages === null ? '' : row.needsProductImages ? '是' : '否'
  if (key === 'needsMold') return row.needsMold === null ? '' : row.needsMold ? '是' : '否'
  return row[key] ?? ''
}

export function appendImportedProductionRows(current: GridRow[], imported: GridRow[]) {
  const isBlank = current.length === 1 && !current[0]!.ok && !current[0]!.attachments?.length
    && allGridColumns.every(({ key }) => !gridCellValue(current[0]!, key) || (key === 'saleCurrency' && current[0]!.saleCurrency === DEFAULT_SALE_CURRENCY))
  const retained = isBlank ? [] : current
  if (retained.length + imported.length > GRID_MAX_ROWS) throw new Error(`导入后超过 ${GRID_MAX_ROWS} 行，请减少导入行数或删除空行后重试。`)
  return [...retained, ...imported]
}

export function updateGridCell(row: GridRow, key: GridField, value: string): GridRow {
  if (row.ok) return row
  if (key === 'orderType') return {
    ...row, orderType: value ? [value] : [],
    needsCadConfirmation: value === '串珠款' ? false : row.orderType[0] === '串珠款' ? null : row.needsCadConfirmation,
    needsProductImages: value === '串珠款' ? false : row.orderType[0] === '串珠款' ? null : row.needsProductImages,
    needsMold: value === '串珠款' ? false : null, result: undefined,
  }
  if (key === 'needsCadConfirmation') return { ...row, needsCadConfirmation: row.orderType[0] === '串珠款' ? false : value !== '' ? value === '是' : null, result: undefined }
  if (key === 'needsProductImages') return { ...row, needsProductImages: row.orderType[0] === '串珠款' ? false : value !== '' ? value === '是' : null, result: undefined }
  if (key === 'needsMold') return { ...row, needsMold: row.orderType[0] === '串珠款' ? false : row.orderType[0] === '大货' && value !== '' ? value === '是' : null, result: undefined }
  return { ...row, [key]: value, result: undefined }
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
  'SKU': 'sku', '业务SKU': 'sku', '马帮单号': 'mabangOrder', '售价（RMB）': 'salePrice', '售价': 'salePrice', '客户售价': 'salePrice', '售价单位': 'saleCurrency', '售价币种': 'saleCurrency',
  '需要确认模具': 'needsMold',
  '是否需要模具': 'needsMold',
  '是否需要确认模具': 'needsMold',
  '是否需要版种': 'needsMold',
  '是否需要确认版种': 'needsMold',
  '需要确认版种': 'needsMold',
  '是否需要提供产品影像': 'needsProductImages',
  '需要提供产品影像': 'needsProductImages',
  '是否需要确认CAD': 'needsCadConfirmation',
  '需要确认CAD': 'needsCadConfirmation',
  '需要确认CAD图': 'needsCadConfirmation',
  '是否需要确认CAD图': 'needsCadConfirmation',
  '收取客户的版费（RMB）': 'customerVersionFee', '客户Logo': 'customerLogos', '备注': 'remark', '业务备注': 'remark', '生产单业务备注': 'remark',
  '原表合计（参考）': 'importedTotal', '单价': 'supplierUnitPrice', '确认工费': 'confirmedLaborFee',
  '业务生产要求': 'productionRequirements', '生产要求（业务填写）': 'productionRequirements', '生产要求(业务填写)': 'productionRequirements',
  '产品图片': 'productImages', '镭射DXF': 'dxfFiles', 'DXF': 'dxfFiles', '图片': 'productImages', '包装': 'packagingImages', '数量': 'orderQuantity',
}
function headerKey(value: string) {
  const label = normalizeCadImageHeader(value.replace(/[\s*]/g, ''))
  return headerAliases[label] ?? allGridColumns.find((col) => col.label === label)?.key
    ?? allGridAttachmentColumns.find((col) => col.label.replace(/\s/g, '') === label)?.slot
}
export function productionGridClipboardHeaders(cells: string[][]) {
  const headers = cells[0]?.map(headerKey) ?? []
  return headers.length > 1 && headers.every(Boolean) && new Set(headers).size === headers.length ? headers : null
}

export function pasteGridCells(rows: GridRow[], startRow: number, startColumn: number, cells: string[][], role: ProductionCreationRole = 'sales', columnOrder?: readonly string[], handlers: readonly ProductionGridHandler[] = [], displayColumns?: GridDisplayColumn[]): GridRow[] {
  const columns = displayColumns ? displayColumns.filter((column): column is GridColumn => 'key' in column) : creationGridColumns(role)
  const attachments = displayColumns ? displayColumns.filter((column): column is (typeof allGridAttachmentColumns)[number] => 'slot' in column) : creationGridAttachmentColumns(role)
  const headers = productionGridClipboardHeaders(cells)
  const hasHeaders = headers !== null
  if (hasHeaders && headers.some((key) => ![...columns.map((col) => col.key), ...attachments.map((col) => col.slot)].includes(key as never))) throw new Error(displayColumns ? '粘贴内容包含当前表格不支持的字段，请使用工费单模板。' : '粘贴内容包含其他建单身份的字段，请先切换建单身份。')
  const data = hasHeaders ? cells.slice(1) : cells
  if (!data.length) return rows
  if (startRow + data.length > GRID_MAX_ROWS) throw new Error('粘贴后超过 100 行，请减少粘贴范围。')
  const visibleKeys = (displayColumns ?? creationGridDisplayColumns(role, columnOrder)).map(gridColumnId)
  if (data.some((line) => !hasHeaders && startColumn + line.length > visibleKeys.length)) throw new Error('粘贴列数超出表格，请从正确的起始单元格粘贴。')
  const next = [...rows]
  while (next.length < startRow + data.length) next.push(newGridRow())
  data.forEach((line, offset) => {
    const rowIndex = startRow + offset
    if (next[rowIndex].ok) throw new Error('粘贴范围包含已创建的行，请选择未创建的行。')
    const cellsForRow = line.map((value, column) => ({
      key: hasHeaders ? headers[column] : visibleKeys[startColumn + column],
      value,
    }))
    cellsForRow.sort((left, right) => Number(right.key === 'orderType') - Number(left.key === 'orderType'))
    cellsForRow.forEach(({ key, value }) => {
      if (!key) throw new Error('粘贴数据列数与表头不一致。')
      const field = columns.find((col) => col.key === key)
      if (!field) {
        if (value.trim()) throw new Error('附件名称不能代替文件，请在附件单元格粘贴或拖入实际图片 / DXF 文件。')
        return
      }
      let normalized = field.options || field.key === 'handlerId' ? value.trim() : value
      if (field.key === 'handlerId' && normalized) {
        const candidate = normalized.trim()
        const matches = handlers.filter((person) => person.unionId === candidate || person.name.trim() === candidate)
        if (matches.length !== 1 || !matches[0]!.unionId) throw new Error('第 ' + (rowIndex + 1) + ' 行跟单员须从名单中选择；同名人员请在表格下拉中选择。')
        normalized = matches[0]!.unionId
      }
      if (normalized && field.options && !field.options.includes(normalized)) throw new Error(`第 ${rowIndex + 1} 行${field.label}须为${field.options.join('或')}。`)
      next[rowIndex] = updateGridCell(next[rowIndex], field.key, normalized)
    })
    if (next[rowIndex].orderType[0] !== '大货') next[rowIndex] = { ...next[rowIndex], needsMold: next[rowIndex].orderType[0] === '串珠款' ? false : null }
  })
  return next
}

export function validateGridAttachments(attachments: ProductionOrderFile[], options: { unlimitedProductImages?: boolean } = {}) {
  for (const { slot, file } of attachments) {
    if (slot !== 'dxfFiles' && !file.type.startsWith('image/')) throw new Error('产品图片和LOGO图仅支持图片文件。')
    if (!file.size) throw new Error(`文件“${file.name}”为空，请重新选择。`)
  }
  if (allGridAttachmentColumns.some(({ slot }) => attachments.filter((item) => item.slot === slot).length > 10)) throw new Error('每行每类附件最多 10 个。')
  const bounded = options.unlimitedProductImages ? attachments.filter(({ slot }) => slot !== 'productImages') : attachments
  if (bounded.reduce((size, item) => size + item.file.size, 0) > 16 * 1024 * 1024) throw new Error(options.unlimitedProductImages ? '每行非产品图附件总大小不能超过 16MB。' : '每行附件总大小不能超过 16MB。')
}

export function fillGridDown(rows: GridRow[], sourceRow: number, endRow: number, column: number, role: ProductionCreationRole = 'sales', columnOrder?: readonly string[], displayColumns?: GridDisplayColumn[]): GridRow[] {
  if (endRow <= sourceRow) return rows
  const source = rows[sourceRow]
  if (source.ok) return rows
  const selected = (displayColumns ?? creationGridDisplayColumns(role, columnOrder))[column]
  const field = selected && 'key' in selected ? selected : undefined
  const attachment = selected && 'slot' in selected ? selected : undefined
  return rows.map((row, index) => {
    if (index <= sourceRow || index > endRow) return row
    if (row.ok) throw new Error('填充范围包含已创建的行，请缩小范围。')
    if (field) return updateGridCell(row, field.key, gridCellValue(source, field.key))
    if (!attachment) return row
    const attachments = [...(row.attachments ?? []).filter((item) => item.slot !== attachment.slot),
      ...(source.attachments ?? []).filter((item) => item.slot === attachment.slot)]
    validateGridAttachments(attachments, { unlimitedProductImages: role === 'sales' })
    return { ...row, attachments, result: undefined }
  })
}
