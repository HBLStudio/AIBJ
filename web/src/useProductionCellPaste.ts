import { useRef, useState, type ClipboardEvent } from 'react'
import { productionClipboardAnchor, productionClipboardCell } from './productionClipboardTarget'
import { isProductionGridPaste, planProductionCellPaste, type ProductionPasteIssue } from './productionTableClipboard'
import { productionCellInputValue, type ProductionTableAccess } from './productionTableEditing'
import type { ProductionTableEditing } from './useProductionTableEditing'
import type { ProductionCellRange } from './productionCellSelection'
import type { ProductionListRecord } from './productionWorkspaceTypes'

export type ProductionClipboardOptions = { access: ProductionTableAccess; editing: ProductionTableEditing; notify: (tone: 'success' | 'failure', title: string, detail?: string, duration?: number) => void }
type Plan = NonNullable<ReturnType<typeof planProductionCellPaste>>
type Pending = { destination: ProductionCellRange; text: string; signature: string; table: HTMLElement; plan: Plan }
type Report = { staged: number; unchanged: number; issues: ProductionPasteIssue[] }

export function useProductionCellPaste(rows: ProductionListRecord[], fields: string[], range: ProductionCellRange | null, focusedCell: ProductionCellRange['anchor'] | null, clipboard: ProductionClipboardOptions | undefined, select: (range: ProductionCellRange) => void) {
  const [preview, setPreview] = useState<Pending | null>(null)
  const [report, setReport] = useState<Report | null>(null)
  const busy = useRef(false)
  const latest = useRef({ rows, fields, clipboard, select })
  latest.current = { rows, fields, clipboard, select }
  const signature = () => JSON.stringify([latest.current.rows.map((row) => row.id), latest.current.fields])
  const planFor = (destination: ProductionCellRange, text: string) => {
    const { rows, fields, clipboard } = latest.current
    if (!clipboard) return null
    return planProductionCellPaste(destination, rows, fields, text, clipboard.access,
      (field, record) => clipboard.editing.drafts[record.id + ':' + field]?.value ?? productionCellInputValue(field, record),
      (target) => Object.entries(clipboard.editing.drafts).some(([key, draft]) => key !== target.record.id + ':' + target.field && draft.record.id === target.record.id && draft.editor.key === target.editor.key && draft.status !== 'saved' && (draft.status === 'error' || draft.value.trim() !== draft.original.trim())))
  }
  const apply = async (pending: Pending) => {
    const { clipboard, select, rows } = latest.current
    if (!clipboard || busy.current) return
    setPreview(null)
    if (signature() !== pending.signature) { clipboard.notify('failure', '未粘贴', '列表行列已变化，请重新选择目标粘贴。'); return }
    if (clipboard.editing.batchSaving || clipboard.editing.saving) { clipboard.notify('failure', '无法粘贴', '正在保存，请稍后重试。'); return }
    busy.current = true
    try {
      const plan = planFor(pending.destination, pending.text)
      if (!plan) return
      const result = await clipboard.editing.fillCells(plan.targets, clipboard.editing.active ?? pending.destination.anchor.row + ':' + pending.destination.anchor.field, true)
      const issues = [...plan.issues, ...result.skippedTargets.map(({ target, reason }) => ({ sourceRow: 0, sourceColumn: 0, targetRow: rows.findIndex((row) => row.id === target.record.id) + 1, recordLabel: target.record.businessId || target.record.id, fieldLabel: target.label, reason }))]
      setReport(issues.length ? { staged: result.staged, unchanged: plan.unchanged, issues } : null)
      select(plan.range)
      requestAnimationFrame(() => Array.from(pending.table.querySelectorAll<HTMLElement>('td[data-production-field]')).find((node) => node.dataset.productionField === plan.range.anchor.field && node.closest<HTMLElement>('[data-production-record]')?.dataset.productionRecord === plan.range.anchor.row)?.focus({ preventScroll: true }))
      const skipped = plan.skipped + result.skipped
      if (!result.staged && skipped) { clipboard.notify('failure', '未粘贴', '跳过 ' + skipped + ' 个只读、页外或冲突单元格。' + (plan.unchanged ? '其余 ' + plan.unchanged + ' 个与原值相同。' : '没有写入任何修改。')); return }
      if (!result.staged && !plan.unchanged) { clipboard.notify('failure', '未粘贴', '当前没有可修改的单元格。'); return }
      clipboard.notify('success', '已粘贴', result.staged ? result.staged + ' 个单元格，点击保存后提交。' + (skipped ? '跳过 ' + skipped + ' 个，请查看明细。' : '') : '内容与原值相同，无需重复修改。', 2400)
    } catch (reason) { clipboard.notify('failure', '粘贴失败', reason instanceof Error ? reason.message : '请检查内容后重试。') }
    finally { busy.current = false }
  }
  const onPaste = (event: ClipboardEvent<HTMLElement>) => {
    if (!clipboard || event.clipboardData.files.length || !event.clipboardData.types.includes('text/plain')) return
    const target = event.target
    const text = event.clipboardData.getData('text/plain')
    const gridPaste = isProductionGridPaste(text, event.clipboardData.getData('text/html'), target instanceof HTMLTextAreaElement)
    const cellAnchor = productionClipboardAnchor(productionClipboardCell(event.currentTarget, target))
    let destination = range ?? (cellAnchor ? { anchor: cellAnchor, focus: cellAnchor } : focusedCell ? { anchor: focusedCell, focus: focusedCell } : null)
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
      if (target.disabled || target.readOnly) return
      if (!gridPaste) {
        if (!target.closest('td[data-production-field]')) return
        const before = target.value
        requestAnimationFrame(() => { if (target.value !== before) clipboard.notify('success', '已粘贴', '修改暂存，点击保存后提交。', 1800) })
        return
      }
      destination = cellAnchor ? { anchor: cellAnchor, focus: cellAnchor } : null
    } else if (target instanceof Element && target.closest('select,[contenteditable="true"],[role="combobox"]')) {
      if (!cellAnchor) return
      destination = { anchor: cellAnchor, focus: cellAnchor }
    }
    if (!destination) return
    event.preventDefault()
    if (busy.current || clipboard.editing.batchSaving || clipboard.editing.saving) { clipboard.notify('failure', '无法粘贴', '正在保存，请稍后重试。'); return }
    try {
      const plan = planFor(destination, text)
      if (!plan) return
      const pending = { destination, text, signature: signature(), table: event.currentTarget, plan }
      setReport(null)
      if (plan.issues.length && plan.targets.length) setPreview(pending)
      else void apply(pending)
    } catch (reason) { clipboard.notify('failure', '粘贴失败', reason instanceof Error ? reason.message : '请检查内容后重试。') }
  }
  const cancel = () => {
    if (preview) {
      latest.current.select(preview.destination)
      requestAnimationFrame(() => Array.from(preview.table.querySelectorAll<HTMLElement>('td[data-production-field]')).find((node) => node.dataset.productionField === preview.destination.anchor.field && node.closest<HTMLElement>('[data-production-record]')?.dataset.productionRecord === preview.destination.anchor.row)?.focus({ preventScroll: true }))
    }
    setPreview(null)
  }
  return { onPaste, preview, report, confirm: () => { if (preview) void apply(preview) }, cancel, clearReport: () => setReport(null) }
}

export type ProductionCellPaste = ReturnType<typeof useProductionCellPaste>
