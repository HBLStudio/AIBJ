import { useRef, useState } from 'react'
import type { ProductionCellRange } from './productionCellSelection'
import { cellInProductionRange } from './productionCellSelection'
import { productionCellInputValue } from './productionTableEditing'
import { planProductionCellClear, type ProductionClearIssue } from './productionTableClear'
import type { ProductionClipboardOptions } from './useProductionCellPaste'
import type { ProductionListRecord } from './productionWorkspaceTypes'

type Report = { staged: number; unchanged: number; issues: ProductionClearIssue[] }

export function useProductionCellClear(rows: ProductionListRecord[], fields: string[], range: ProductionCellRange | null, clipboard: ProductionClipboardOptions | undefined) {
  const [report, setReport] = useState<Report | null>(null)
  const busy = useRef(false)
  const clearCells = async (point: ProductionCellRange['anchor'], singleCell = false) => {
    if (!clipboard || busy.current) return
    if (clipboard.editing.batchSaving || clipboard.editing.saving) { clipboard.notify('failure', '无法清空', '正在保存，请稍后重试。'); return }
    busy.current = true
    try {
      const destination = !singleCell && cellInProductionRange(range, point.row, point.field, rows, fields) ? range : { anchor: point, focus: point }
      const plan = planProductionCellClear(destination, rows, fields, clipboard.access, (field, record) => clipboard.editing.drafts[record.id + ':' + field]?.value ?? productionCellInputValue(field, record))
      if (!plan) return
      const result = plan.targets.length ? await clipboard.editing.fillCells(plan.targets, clipboard.editing.active ?? point.row + ':' + point.field, true) : { staged: 0, skippedTargets: [] }
      const issues = [...plan.issues, ...result.skippedTargets.map(({ target, reason }) => ({ row: rows.findIndex((row) => row.id === target.record.id) + 1, recordLabel: target.record.businessId || target.record.id, fieldLabel: target.label, reason }))]
      setReport(issues.length ? { staged: result.staged, unchanged: plan.unchanged, issues } : null)
      clipboard.notify(result.staged || !issues.length ? 'success' : 'failure', result.staged ? '已清空所选内容' : issues.length ? '未清空' : '无需清空', (result.staged ? '已暂存 ' + result.staged + ' 个单元格，可撤销，点击保存后提交。' : '没有新增修改。') + (issues.length ? '跳过 ' + issues.length + ' 个，请查看清空明细。' : ''), 2600)
    } catch (reason) { clipboard.notify('failure', '清空失败', reason instanceof Error ? reason.message : '请重试。') }
    finally { busy.current = false }
  }
  return { clearCells, clearCell: (point: ProductionCellRange['anchor']) => clearCells(point, true), report, clearReport: () => setReport(null) }
}
