import { useRef, useState, type ClipboardEvent } from 'react'
import { productionClipboardAnchor, productionClipboardCell } from './productionClipboardTarget'
import { planProductionCellPaste, type ProductionPasteIssue, type ProductionPasteNormalization } from './productionTableClipboard'
import { parseProductionClipboardData, type ProductionClipboardData } from './productionClipboardData'
import { productionPasteDestination } from './productionPasteDestination'
import { productionFillDownSource } from './productionFillDown'
import { productionEditorPaste } from './productionEditorPaste'
import { formatSelectionTsv } from './dataWorkspaceSelection'
import { productionCellEditor, productionCellInputValue, type ProductionTableAccess } from './productionTableEditing'
import type { ProductionTableEditing } from './useProductionTableEditing'
import type { ProductionCellRange } from './productionCellSelection'
import type { ProductionListRecord } from './productionWorkspaceTypes'
import { resolveProductionImageClipboard } from './productionImageClipboard'
import { productionClipboardFiles } from './productionTableAttachments'
import { productionTableUploadSlot } from './productionTableFieldPolicy'
import { productionFieldById } from './productionWorkspaceTypes'
import { productionAttachmentFiles } from './productionAttachmentClear'

export type ProductionClipboardOptions = { access: ProductionTableAccess; editing: ProductionTableEditing; notify: (tone: 'success' | 'failure', title: string, detail?: string, duration?: number) => void }
type Plan = NonNullable<ReturnType<typeof planProductionCellPaste>>
type Pending = { destination: ProductionCellRange; data: ProductionClipboardData; signature: string; table: HTMLElement; plan: Plan; mode: 'paste' | 'fill'; previewReason?: string; sourceRow?: string; selection?: ProductionCellRange; originalSelection?: ProductionCellRange; originalFocus?: ProductionCellRange['anchor'] }
type Report = { staged: number; unchanged: number; issues: ProductionPasteIssue[]; normalizations: ProductionPasteNormalization[]; mode: 'paste' | 'fill' }

export function useProductionCellPaste(rows: ProductionListRecord[], fields: string[], range: ProductionCellRange | null, focusedCell: ProductionCellRange['anchor'] | null, clipboard: ProductionClipboardOptions | undefined, select: (range: ProductionCellRange, active?: ProductionCellRange['anchor']) => void) {
  const [preview, setPreview] = useState<Pending | null>(null)
  const [report, setReport] = useState<Report | null>(null)
  const busy = useRef(false)
  const excelTarget = useRef<{ destination: ProductionCellRange; point: ProductionCellRange['anchor']; signature: string; table: HTMLElement } | null>(null)
  const latest = useRef({ rows, fields, clipboard, select })
  latest.current = { rows, fields, clipboard, select }
  const signature = () => JSON.stringify([latest.current.rows.map((row) => row.id), latest.current.fields])
  const readValue = (field: string, record: ProductionListRecord) => latest.current.clipboard?.editing.drafts[record.id + ':' + field]?.value ?? productionCellInputValue(field, record)
  const planFor = (destination: ProductionCellRange, data: ProductionClipboardData, sourceRow?: string) => {
    const { rows, fields, clipboard } = latest.current
    if (!clipboard) return null
    return planProductionCellPaste(destination, rows, fields, data, clipboard.access, readValue, (target) => {
      if (sourceRow) {
        const record = rows.find((record) => record.id === sourceRow)
        const source = record && productionCellEditor(target.field, record, clipboard.access)
        if (!source) return '顶行来源在当前权限或流程下不可编辑，未向下填充'
        if (source.key !== target.editor.key || source.endpoint !== target.editor.endpoint) return '来源与目标对应不同业务字段，未向下填充'
      }
      return Object.entries(clipboard.editing.drafts).some(([key, draft]) => key !== target.record.id + ':' + target.field && draft.record.id === target.record.id && draft.editor.key === target.editor.key && draft.status !== 'saved' && (draft.status === 'error' || draft.value.trim() !== draft.original.trim()))
    })
  }
  const apply = async (pending: Pending) => {
    const { clipboard, select, rows } = latest.current
    if (!clipboard || busy.current) return
    setPreview(null)
    if (signature() !== pending.signature) { clipboard.notify('failure', '未应用', '列表行列已变化，请重新选择目标。'); return }
    if (clipboard.editing.batchSaving || clipboard.editing.saving) { clipboard.notify('failure', '无法应用', '正在保存，请稍后重试。'); return }
    busy.current = true
    try {
      const plan = planFor(pending.destination, pending.data, pending.sourceRow)
      if (!plan) return
      const imageBaseline = (value: Plan) => JSON.stringify(value.imageTargets.map((target) => [target.record.id, target.field, productionAttachmentFiles(target.record, target.field).map((file) => file.fileToken)]))
      if (imageBaseline(plan) !== imageBaseline(pending.plan)) throw new Error('预览后目标图片已变化，请重新粘贴并核对原图。')
      const result = await clipboard.editing.pasteCells(plan.targets, plan.imageTargets, clipboard.editing.active ?? pending.destination.anchor.row + ':' + pending.destination.anchor.field)
      const issues = [...plan.issues, ...result.skippedTargets.map(({ target, reason }) => ({ sourceRow: 0, sourceColumn: 0, targetRow: rows.findIndex((row) => row.id === target.record.id) + 1, recordLabel: target.record.businessId || target.record.id, fieldLabel: target.label, reason }))]
      setReport(issues.length || plan.normalizations.length ? { staged: result.staged, unchanged: plan.unchanged, issues, normalizations: plan.normalizations, mode: pending.mode } : null)
      const selected = pending.selection ?? plan.range
      const active = pending.selection ? pending.originalFocus ?? selected.anchor : selected.anchor
      select(selected, active)
      requestAnimationFrame(() => Array.from(pending.table.querySelectorAll<HTMLElement>('td[data-production-field]')).find((node) => node.dataset.productionField === active.field && node.closest<HTMLElement>('[data-production-record]')?.dataset.productionRecord === active.row)?.focus({ preventScroll: true }))
      const skipped = plan.skipped + result.skipped
      const action = pending.mode === 'fill' ? '填充' : '粘贴'
      if (!result.staged && skipped) { clipboard.notify('failure', '未' + action, '跳过 ' + skipped + ' 个单元格。' + (plan.unchanged ? '其余 ' + plan.unchanged + ' 个与原值相同。' : '没有写入任何修改。')); return }
      if (!result.staged && !plan.unchanged) { clipboard.notify('failure', '未' + action, '当前没有可修改的单元格。'); return }
      clipboard.notify('success', '已' + action, result.staged ? result.staged + ' 个单元格，可整批撤销，点击保存后提交。' + (skipped ? '跳过 ' + skipped + ' 个，请查看明细。' : '') : '内容与原值相同，无需重复修改。', 2400)
    } catch (reason) { clipboard.notify('failure', '应用失败', reason instanceof Error ? reason.message : '请检查内容后重试。') }
    finally { busy.current = false }
  }
  const prepare = (pending: Pending) => {
    setReport(null)
    if ((pending.plan.targets.length || pending.plan.imageTargets.length) && (pending.previewReason || pending.plan.issues.length || pending.plan.normalizations.length || pending.plan.imageTargets.length > 1)) setPreview(pending)
    else void apply(pending)
  }
  const pasteInEditor = (target: HTMLInputElement | HTMLTextAreaElement, text: string, html: string) => {
    if (!clipboard || !target.closest('td[data-production-field]')) return false
    const point = productionClipboardAnchor(productionClipboardCell(target.closest('table')!, target))
    if (!point || clipboard.editing.active !== point.row + ':' + point.field) return false
    const data = /<table[\s>]/i.test(html) ? parseProductionClipboardData(text, html) : null
    if (data?.unsupported?.length) throw new Error('图片或嵌入对象请退出文字编辑，在附件单元格粘贴。原内容已保留。')
    const scalar = data?.cells.length === 1 && data.cells[0]?.length === 1
    const value = scalar ? target instanceof HTMLInputElement && target.type === 'number' ? data.numbers?.[0]?.[0] ?? data.cells[0]![0]! : data.cells[0]![0]! : text || (data ? formatSelectionTsv(data.cells) : '')
    const result = productionEditorPaste(target.value, target.selectionStart, target.selectionEnd, value, { multiline: target instanceof HTMLTextAreaElement, numeric: target instanceof HTMLInputElement && target.type === 'number', maxLength: target.maxLength })
    clipboard.editing.change(point.row + ':' + point.field, result.value)
    requestAnimationFrame(() => { if (!(target instanceof HTMLInputElement) || target.type !== 'number') target.setSelectionRange(result.caret, result.caret) })
    clipboard.notify('success', '已粘贴', '文字已插入当前编辑格，点击保存后提交。', 1800)
    return true
  }
  const onPaste = (event: ClipboardEvent<HTMLElement>) => {
    if (!clipboard) return
    const text = event.clipboardData.getData('text/plain')
    const html = event.clipboardData.getData('text/html')
    const files = productionClipboardFiles(event.clipboardData)
    if (!files.length && !event.clipboardData.types.includes('text/plain') && !/<table[\s>]/i.test(html)) return
    const target = event.target
    if ((target instanceof HTMLInputElement && target.type !== 'checkbox' || target instanceof HTMLTextAreaElement) && !target.hasAttribute('data-production-input-sink')) {
      if (files.length && !/<table[\s>]/i.test(html)) return
      if (target.disabled || target.readOnly || !target.closest('td[data-production-field]')) return
      event.preventDefault()
      if (busy.current || clipboard.editing.batchSaving || clipboard.editing.saving) { clipboard.notify('failure', '无法粘贴', '正在保存，请稍后重试。'); return }
      try { pasteInEditor(target, text, html) } catch (reason) { clipboard.notify('failure', '未粘贴', reason instanceof Error ? reason.message : '原内容已保留，请重试。') }
      return
    }
    const cellAnchor = productionClipboardAnchor(productionClipboardCell(event.currentTarget, target))
    let destination = range ?? (cellAnchor ? { anchor: cellAnchor, focus: cellAnchor } : focusedCell ? { anchor: focusedCell, focus: focusedCell } : null)
    if (target instanceof Element && target.closest('select,input[type="checkbox"],[contenteditable="true"],[role="combobox"]')) destination = cellAnchor ? { anchor: cellAnchor, focus: cellAnchor } : null
    if (!destination) return
    if (files.length && !/<table[\s>]/i.test(html) && cellAnchor) {
      const record = rows.find((row) => row.id === cellAnchor.row)
      const slot = record && productionTableUploadSlot(cellAnchor.field, record, clipboard.access)
      if (record && (slot === 'dxfFiles' || slot === 'cadImages' && files.some((file) => !file.type.startsWith('image/')))) {
        event.preventDefault()
        clipboard.editing.attachments.stage(record, cellAnchor.field, productionFieldById.get(cellAnchor.field)?.label ?? cellAnchor.field, slot, files)
        return
      }
    }
    event.preventDefault()
    if (busy.current || clipboard.editing.batchSaving || clipboard.editing.saving) { clipboard.notify('failure', '无法粘贴', '正在保存，请稍后重试。'); return }
    const table = event.currentTarget
    const originalSignature = signature()
    const point = cellAnchor ?? focusedCell ?? destination.anchor
    const originalDestination = destination
    const imageMode = originalDestination.anchor.row === originalDestination.focus.row && originalDestination.anchor.field === originalDestination.focus.field && clipboard.editing.attachments.editingKey === point.row + ':' + point.field ? 'append' : 'replace'
    busy.current = true
    void (async () => {
      let handedOff = false
      try {
        const data = parseProductionClipboardData(text, html)
        const resolvedImages = await resolveProductionImageClipboard({ text, html, files }, data.cells)
        if (signature() !== originalSignature) throw new Error('读取图片期间列表行列已变化，请重新选择目标。')
        const resolvedKeys = new Set(resolvedImages.images.map((image) => image.row + ':' + image.column))
        const errorKeys = new Set(resolvedImages.issues.map((issue) => issue.row + ':' + issue.column))
        data.unsupported = [...(data.unsupported ?? []).filter((issue) => !resolvedKeys.has(issue.row + ':' + issue.column) && !errorKeys.has(issue.row + ':' + issue.column)), ...resolvedImages.issues]
        data.images = resolvedImages.images
        data.imageMode = imageMode
        const resolved = productionPasteDestination(originalDestination, point, rows, fields, data)
        const plan = planFor(resolved.destination, data)
        if (!plan) return
        busy.current = false
        handedOff = true
        prepare({ ...resolved, data, signature: originalSignature, table, plan, mode: 'paste', originalSelection: originalDestination, originalFocus: point })
      } catch (reason) { clipboard.notify('failure', '粘贴失败', reason instanceof Error ? reason.message : '请检查内容后重试。') }
      finally { if (!handedOff) busy.current = false }
    })()
  }
  const fillDown = (point: ProductionCellRange['anchor'], table: HTMLElement) => {
    if (!clipboard || busy.current || clipboard.editing.batchSaving || clipboard.editing.saving) return
    try {
      const selected = range ?? { anchor: point, focus: point }
      const source = productionFillDownSource(selected, rows, fields, readValue)
      const data = { cells: source.cells }
      const plan = planFor(source.destination, data, source.sourceRow)
      if (plan) prepare({ ...source, data, signature: signature(), table, plan, mode: 'fill', selection: selected, originalFocus: point })
    } catch (reason) { clipboard.notify('failure', '无法向下填充', reason instanceof Error ? reason.message : '请检查选区。') }
  }
  const beginExcel = () => {
    const destination = range ?? (focusedCell ? { anchor: focusedCell, focus: focusedCell } : null)
    if (!destination) { excelTarget.current = null; return }
    const point = focusedCell ?? destination.anchor
    const cell = Array.from(document.querySelectorAll<HTMLElement>('td[data-production-field]')).find((node) => node.dataset.productionField === point.field && node.closest<HTMLElement>('[data-production-record]')?.dataset.productionRecord === point.row)
    const table = cell?.closest('table')
    excelTarget.current = table ? { destination, point, table, signature: signature() } : null
  }
  const completeExcel = (data: ProductionClipboardData) => {
    const target = excelTarget.current
    if (!target || !clipboard) throw new Error('请先在生产列表选中目标图片格，再读取原Excel。')
    if (busy.current || clipboard.editing.batchSaving || clipboard.editing.saving) throw new Error('正在保存，请稍后重试。')
    if (signature() !== target.signature) throw new Error('读取文件期间列表行列已变化，请关闭后重新选择目标。')
    const resolved = productionPasteDestination(target.destination, target.point, rows, fields, data)
    const plan = planFor(resolved.destination, { ...data, imageMode: 'replace' })
    if (!plan) throw new Error('目标单元格已不可用，请重新选择。')
    setReport(null)
    setPreview({ ...resolved, previewReason: resolved.previewReason ?? '已按原Excel区域保留行列位置，请核对图片与目标生产单。', data: { ...data, imageMode: 'replace' }, signature: target.signature, table: target.table, plan, mode: 'paste', originalSelection: target.destination, originalFocus: target.point })
  }
  const cancel = () => {
    if (preview) {
      const active = preview.originalFocus ?? preview.destination.anchor
      latest.current.select(preview.originalSelection ?? preview.selection ?? preview.destination, active)
      requestAnimationFrame(() => Array.from(preview.table.querySelectorAll<HTMLElement>('td[data-production-field]')).find((node) => node.dataset.productionField === active.field && node.closest<HTMLElement>('[data-production-record]')?.dataset.productionRecord === active.row)?.focus({ preventScroll: true }))
    }
    setPreview(null)
  }
  const imageDestination = focusedCell ?? range?.anchor
  const imageRecord = rows.find((row) => row.id === imageDestination?.row)
  const canReadExcel = Boolean(clipboard && imageDestination && imageRecord && productionTableUploadSlot(imageDestination.field, imageRecord, clipboard.access) && !clipboard.editing.batchSaving && !clipboard.editing.saving)
  return { onPaste, fillDown, beginExcel, completeExcel, canReadExcel, excelOwner: imageDestination?.row, preview, report, confirm: () => { if (preview) void apply(preview) }, cancel, clearReport: () => setReport(null) }
}

export type ProductionCellPaste = ReturnType<typeof useProductionCellPaste>
