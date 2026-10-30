import type { ProductionCellRange } from './productionCellSelection'
import { productionCellEditor, productionCellInputValue, productionCellPatch, type ProductionTableAccess } from './productionTableEditing'
import { productionTableFieldAction, productionTableReadOnlyReason, productionTableUploadSlot } from './productionTableFieldPolicy'
import type { ProductionFillTarget } from './productionTableFill'
import { productionFieldById, type ProductionListRecord } from './productionWorkspaceTypes'

export type ProductionClearIssue = { row: number; recordLabel: string; fieldLabel: string; reason: string }

export function planProductionCellClear(range: ProductionCellRange | null, records: ProductionListRecord[], fields: string[], access: ProductionTableAccess, readValue = productionCellInputValue) {
  if (!range) return null
  const rows = [range.anchor.row, range.focus.row].map((id) => records.findIndex((record) => record.id === id))
  const columns = [range.anchor.field, range.focus.field].map((field) => fields.indexOf(field))
  if (Math.min(...rows, ...columns) < 0) return null
  const targets: ProductionFillTarget[] = []
  const issues: ProductionClearIssue[] = []
  let unchanged = 0
  for (let row = Math.min(...rows); row <= Math.max(...rows); row++) {
    const record = records[row]!
    for (let column = Math.min(...columns); column <= Math.max(...columns); column++) {
      const field = fields[column]!
      const label = productionFieldById.get(field)?.label ?? field
      const issue = (reason: string) => issues.push({ row: row + 1, recordLabel: record.businessId || record.sku || record.id, fieldLabel: label, reason })
      const editor = productionCellEditor(field, record, access)
      if (!editor) {
        issue(productionTableFieldAction(field) === 'attachment' && productionTableUploadSlot(field, record, access) ? '附件请通过附件管理移除，本次未清空。' : productionTableReadOnlyReason(field, record))
        continue
      }
      if (readValue(field, record).trim() === '') { unchanged++; continue }
      try { productionCellPatch(editor, '') } catch (reason) {
        issue(editor.kind === 'select' ? '此字段须选择有效选项，不能直接清空。' : reason instanceof Error ? reason.message : '当前字段不允许清空。')
        continue
      }
      targets.push({ record, field, label, editor, value: '' })
    }
  }
  return { targets, issues, unchanged }
}
