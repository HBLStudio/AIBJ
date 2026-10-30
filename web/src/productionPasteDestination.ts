import type { ProductionCellRange } from './productionCellSelection'
import type { ProductionClipboardData } from './productionClipboardData'
import type { ProductionListRecord } from './productionWorkspaceTypes'

export function productionPasteDestination(range: ProductionCellRange, active: ProductionCellRange['anchor'], rows: ProductionListRecord[], fields: string[], data: ProductionClipboardData) {
  const height = Math.abs(rows.findIndex((row) => row.id === range.anchor.row) - rows.findIndex((row) => row.id === range.focus.row)) + 1
  const width = Math.abs(fields.indexOf(range.anchor.field) - fields.indexOf(range.focus.field)) + 1
  const sourceHeight = data.cells.length
  const sourceWidth = Math.max(0, ...data.cells.map((row) => row.length))
  const mismatched = (height > 1 || width > 1) && (sourceHeight > 1 || sourceWidth > 1) && (height !== sourceHeight || width !== sourceWidth)
  return mismatched ? {
    destination: { anchor: active, focus: active },
    previewReason: '选区为 ' + height + ' 行 × ' + width + ' 列，剪贴板为 ' + sourceHeight + ' 行 × ' + sourceWidth + ' 列；将从活动格按剪贴板尺寸展开，不循环铺满。',
  } : { destination: range, previewReason: undefined }
}
