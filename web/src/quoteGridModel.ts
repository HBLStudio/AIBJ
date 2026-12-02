import type { ImportedProduct } from './quoteImport'
import { MATERIAL_OPTIONS, STYLE_OPTIONS } from './quoteImport'
import { matchFieldSelectClipboard } from './fieldSelectClipboard'
import { normalizeCadImageHeader } from './cadImageHeader'

export type QuoteGridRow = ImportedProduct & { files: File[] }
export type QuoteGridField = 'sku' | 'productionRequirement' | 'material' | 'style' | 'customer' | 'supplierNote'
export type QuoteGridPasteField = QuoteGridField | 'productImages' | 'cadImages'

export const quoteGridColumns: { key: QuoteGridField; label: string }[] = [
  { key: 'sku', label: 'SKU' },
  { key: 'productionRequirement', label: '补充描述' },
  { key: 'material', label: '材质' },
  { key: 'style', label: '款式' },
  { key: 'customer', label: '客户名称' },
  { key: 'supplierNote', label: '供应商备注' },
]

const headerAliases: Record<string, QuoteGridField> = {
  sku: 'sku', '业务sku': 'sku',
  补充描述: 'productionRequirement', 生产要求: 'productionRequirement', 产品描述: 'productionRequirement',
  材质: 'material', 款式: 'style', 客户名称: 'customer', 客户: 'customer',
  供应商备注: 'supplierNote',
}

const pasteColumns: Array<{ key: QuoteGridPasteField; label: string }> = [
  ...quoteGridColumns,
  { key: 'productImages', label: '产品图片' },
  { key: 'cadImages', label: 'CAD图' },
]

const pasteHeaderAliases: Record<string, QuoteGridPasteField> = {
  ...headerAliases,
  产品图片: 'productImages',
  产品图: 'productImages',
  图片: 'productImages',
}

export function resolveQuoteGridHeader(value: string): QuoteGridPasteField | undefined {
  const label = value.trim().replace(/[\s*_：:]/g, '')
  return normalizeCadImageHeader(label) === 'CAD图' ? 'cadImages' : pasteHeaderAliases[label.toLowerCase()]
}

export function quoteGridClipboardHasHeaders(cells: string[][]): boolean {
  const headers = cells[0]?.map(resolveQuoteGridHeader) ?? []
  return headers.length > 1 && headers.every(Boolean) && new Set(headers).size === headers.length
}

export function parseQuoteGridClipboard(text: string): string[][] {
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

export function pasteQuoteGridCells(rows: QuoteGridRow[], startRow: number, startColumn: number, cells: string[][], makeRow: () => QuoteGridRow): QuoteGridRow[] {
  const headers = cells[0]?.map(resolveQuoteGridHeader) ?? []
  const hasHeaders = quoteGridClipboardHasHeaders(cells)
  const data = hasHeaders ? cells.slice(1) : cells
  if (!data.length) return rows
  if (startRow < 0 || startColumn < 0 || startRow + data.length > 100) throw new Error('粘贴后超过 100 行，请减少粘贴范围。')
  if (data.some((line) => !hasHeaders && startColumn + line.length > pasteColumns.length)) throw new Error('粘贴列数超出表格，请从正确的起始单元格粘贴。')
  const mapped = data.map((line, rowOffset) => line.map((value, column) => {
    const key = hasHeaders ? headers[column] : pasteColumns[startColumn + column]?.key
    if (key === 'productImages' || key === 'cadImages') return { key: undefined, value: '' }
    if (key !== 'material' && key !== 'style') return { key, value }
    const options = key === 'material' ? MATERIAL_OPTIONS : STYLE_OPTIONS
    const matched = matchFieldSelectClipboard(value, options)
    if (!matched && value.trim()) throw new Error(`第 ${startRow + rowOffset + 1} 行${key === 'material' ? '材质' : '款式'}“${value.trim()}”不在下拉选项中，粘贴已取消。`)
    return { key, value: matched ?? '' }
  }))
  const next = [...rows]
  while (next.length < startRow + data.length) next.push(makeRow())
  mapped.forEach((line, offset) => line.forEach(({ key, value }) => {
    if (key) next[startRow + offset] = { ...next[startRow + offset], [key]: value }
  }))
  return next
}

export function fillQuoteGridDown(rows: QuoteGridRow[], sourceRow: number, endRow: number, column: number): QuoteGridRow[] {
  if (endRow <= sourceRow) return rows
  const source = rows[sourceRow]
  if (!source) return rows
  const field = quoteGridColumns[column]?.key
  return rows.map((row, index) => {
    if (index <= sourceRow || index > endRow) return row
    if (field) return { ...row, [field]: source[field] }
    if (column === quoteGridColumns.length) return { ...row, files: [...source.files], images: [...source.images] }
    if (column === quoteGridColumns.length + 1) return { ...row, cadImages: [...(source.cadImages ?? [])] }
    return row
  })
}
