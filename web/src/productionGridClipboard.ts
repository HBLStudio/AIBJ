import type { ProductionCreationRole } from '../../shared/production-creation-role'
import type { ProductionOrderFile } from './ProductionOrderDialog'
import { GRID_MAX_ROWS, creationGridDisplayColumns, gridColumnId, newGridRow, pasteGridCells, productionGridClipboardHeaders, validateGridAttachments, type GridDisplayColumn, type GridRow, type ProductionGridHandler } from './productionOrderGridModel'

export function pasteProductionGridClipboard(rows: GridRow[], startRow: number, startColumn: number, cells: string[][] | null, imageGrid: File[][][], rawFiles: File[], role: ProductionCreationRole, order: readonly string[], handlers: readonly ProductionGridHandler[] = [], displayColumns?: GridDisplayColumn[]) {
  const columns = displayColumns ?? creationGridDisplayColumns(role, order)
  const attachments = new Set(columns.flatMap((column) => 'slot' in column ? [column.slot] : []))
  const headers = cells ? productionGridClipboardHeaders(cells) : null
  const sourceKey = (column: number) => headers ? headers[column] : columns[startColumn + column] && gridColumnId(columns[startColumn + column]!)
  const additions = new Map<number, ProductionOrderFile[]>()
  const add = (row: number, column: number, files: File[]) => {
    if (!files.length || (headers && row === 0)) return
    const key = sourceKey(column)
    if (!key || !attachments.has(key as ProductionOrderFile['slot'])) return
    const targetRow = startRow + row - (headers ? 1 : 0)
    if (targetRow >= GRID_MAX_ROWS) throw new Error(`粘贴后超过 ${GRID_MAX_ROWS} 行，请减少粘贴范围。`)
    additions.set(targetRow, [...(additions.get(targetRow) ?? []), ...files.map((file) => ({ slot: key as ProductionOrderFile['slot'], file }))])
  }
  imageGrid.forEach((row, rowIndex) => row.forEach((files, column) => add(rowIndex, column, files)))
  if (sourceKey(0) === 'dxfFiles' && rawFiles.length && !imageGrid.some((row) => row.some((files) => files.length))) {
    const count = Math.max(1, (cells?.length ?? 1) - (headers ? 1 : 0))
    rawFiles.forEach((file, index) => add(Math.min(index, count - 1) + (headers ? 1 : 0), 0, [file]))
  }
  // A filename alongside an actual image is metadata, never a replacement for the file.
  const values = cells?.map((line, row) => line.map((value, column) => {
    if (headers && row === 0) return value
    const key = sourceKey(column)
    const targetRow = startRow + row - (headers ? 1 : 0)
    return additions.get(targetRow)?.some((item) => item.slot === key) ? '' : value
  }))
  const next = values ? pasteGridCells(rows, startRow, startColumn, values, role, order, handlers, displayColumns) : [...rows]
  for (const [rowIndex, files] of additions) {
    while (next.length <= rowIndex) next.push(newGridRow())
    const row = next[rowIndex]!
    if (row.ok) throw new Error('粘贴范围包含已创建的行，请选择未创建的行。')
    const attachments = [...(row.attachments ?? []), ...files]
    validateGridAttachments(attachments, { unlimitedProductImages: role === 'sales' })
    next[rowIndex] = { ...row, attachments, result: undefined }
  }
  return next
}
