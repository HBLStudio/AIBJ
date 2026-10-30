import type { ProductionCellRange } from './productionCellSelection'
import { productionCellInputValue } from './productionTableEditing'
import type { ProductionListRecord } from './productionWorkspaceTypes'

export function productionFillDownSource(range: ProductionCellRange, rows: ProductionListRecord[], fields: string[], readValue = productionCellInputValue) {
  const rowA = rows.findIndex((record) => record.id === range.anchor.row)
  const rowB = rows.findIndex((record) => record.id === range.focus.row)
  const colA = fields.indexOf(range.anchor.field)
  const colB = fields.indexOf(range.focus.field)
  if (Math.min(rowA, rowB, colA, colB) < 0) throw new Error('选区已变化，请重新选择。')
  const first = Math.min(rowA, rowB)
  const last = Math.max(rowA, rowB)
  const source = first === last ? first - 1 : first
  if (source < 0) throw new Error('当前页首行上方没有数据；请选择至少两行，从顶行向下填充。')
  const start = first === last ? first : first + 1
  const left = Math.min(colA, colB)
  const right = Math.max(colA, colB)
  const values = fields.slice(left, right + 1).map((field) => readValue(field, rows[source]!))
  return {
    sourceRow: rows[source]!.id,
    destination: { anchor: { row: rows[start]!.id, field: fields[left]! }, focus: { row: rows[last]!.id, field: fields[right]! } },
    cells: Array.from({ length: last - start + 1 }, () => [...values]),
  }
}
