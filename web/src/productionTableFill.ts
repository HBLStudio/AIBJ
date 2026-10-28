import { productionCellEditor, productionCellInputValue, productionCellPatch, type ProductionCellEditor, type ProductionTableAccess } from './productionTableEditing'
import { productionFieldById, type ProductionListRecord } from './productionWorkspaceTypes'

export type ProductionFillTarget = { record: ProductionListRecord; field: string; label: string; editor: ProductionCellEditor; value: string }
export type ProductionFillPlan = { targets: ProductionFillTarget[]; unchanged: number; skipped: number }

export function planProductionTableFill(records: ProductionListRecord[], field: string, sourceId: string, targetId: string, value: string, access: ProductionTableAccess): ProductionFillPlan {
  const plan: ProductionFillPlan = { targets: [], unchanged: 0, skipped: 0 }
  const first = records.findIndex((record) => record.id === sourceId)
  const last = records.findIndex((record) => record.id === targetId)
  if (first < 0 || last <= first) return plan
  const source = productionCellEditor(field, records[first], access)
  if (!source) throw new Error('当前单元格不可编辑，请刷新后重试。')
  productionCellPatch(source, value)
  const label = productionFieldById.get(field)?.label ?? field
  for (const record of records.slice(first + 1, last + 1)) {
    const editor = productionCellEditor(field, record, access)
    // A generic SKU column must never copy a business value into a follower field.
    if (!editor || editor.key !== source.key || editor.endpoint !== source.endpoint) { plan.skipped++; continue }
    if (productionCellInputValue(field, record).trim() === value.trim()) { plan.unchanged++; continue }
    productionCellPatch(editor, value)
    plan.targets.push({ record, field, label, editor, value })
  }
  return plan
}
