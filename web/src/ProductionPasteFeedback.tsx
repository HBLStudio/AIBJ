import { useEffect, useId, useRef, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { UiButton } from './UiButton'
import type { ProductionCellPaste } from './useProductionCellPaste'
import type { ProductionPasteIssue } from './productionTableClipboard'
import { ProductionPasteNormalizations } from './ProductionPasteNormalizations'
import { ProductionPasteImagePreview } from './ProductionPasteImagePreview'
import { ProductionImageExcelFallback } from './ProductionImageExcelFallback'

function IssueTable({ issues }: { issues: ProductionPasteIssue[] }) {
  return <div className="max-h-64 overflow-auto rounded-control border border-border"><table className="w-full text-left text-xs leading-5">
    <thead className="sticky top-0 bg-surface-muted text-muted"><tr><th className="p-2">剪贴板位置</th><th className="p-2">目标记录 / 字段</th><th className="p-2">跳过原因</th></tr></thead>
    <tbody>{issues.map((issue, index) => <tr key={index} className="border-t border-border"><td className="whitespace-nowrap p-2 align-top">{issue.sourceRow ? '第 ' + issue.sourceRow + ' 行 · 第 ' + issue.sourceColumn + ' 列' : '确认时检查'}</td><td className="p-2 align-top">第 {issue.targetRow} 行 · {issue.recordLabel}<br />{issue.fieldLabel}</td><td className="p-2 align-top text-warning">{issue.reason}</td></tr>)}</tbody>
  </table></div>
}

function PastePreview({ state }: { state: ProductionCellPaste }) {
  const title = useId()
  const root = useRef<HTMLElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const close = useRef(state.cancel)
  close.current = state.cancel
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    cancel.current?.focus()
    const key = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); close.current() } }
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('keydown', key); if (previous?.isConnected) previous.focus({ preventScroll: true }) }
  }, [])
  const preview = state.preview!
  const action = preview.mode === 'fill' ? '填充' : '粘贴'
  const targetCount = preview.plan.targets.length + preview.plan.imageTargets.length
  const trap = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Tab') return
    const controls = Array.from(root.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])
    if (event.shiftKey && document.activeElement === controls[0]) { event.preventDefault(); controls.at(-1)?.focus() }
    else if (!event.shiftKey && document.activeElement === controls.at(-1)) { event.preventDefault(); controls[0]?.focus() }
  }
  return createPortal(<div data-production-paste-preview={preview.destination.anchor.row} className="ui-overlay fixed inset-0 z-[120] grid place-items-center p-4" onClick={(event) => { event.stopPropagation(); if (event.target === event.currentTarget) state.cancel() }}>
    <section ref={root} role="dialog" aria-modal="true" aria-labelledby={title} onKeyDown={trap} className="ui-dialog flex max-h-[85dvh] w-full max-w-3xl flex-col overflow-hidden rounded-panel border border-border bg-surface shadow-panel">
      <header className="border-b border-border px-5 py-4"><h2 id={title} className="font-semibold text-ink">{preview.plan.issues.length ? '确认部分' + action : '确认' + action + '范围'}</h2><p className="mt-1 text-sm text-muted">将暂存 {targetCount} 个单元格，跳过 {preview.plan.skipped} 个，{preview.plan.unchanged} 个与原值相同。尚未修改目标单元格。</p>{preview.previewReason && <p className="mt-2 text-sm text-warning">{preview.previewReason}</p>}</header>
      <div className="min-h-0 space-y-4 overflow-y-auto p-5">
        <ProductionPasteImagePreview targets={preview.plan.imageTargets} />
        {preview.previewReason && <div aria-label="将写入的单元格" className="max-h-56 overflow-auto rounded-control border border-border"><table className="w-full text-left text-xs"><thead className="sticky top-0 bg-surface-muted"><tr><th className="p-2">目标记录 / 字段</th><th className="p-2">写入内容（前20格）</th></tr></thead><tbody>{preview.plan.targets.slice(0, 20).map((target) => <tr key={target.record.id + ':' + target.field} className="border-t border-border"><td className="p-2">{target.record.businessId || target.record.id} · {target.label}</td><td className="whitespace-pre-wrap break-all p-2">{target.editor.optionLabels?.[target.value] ?? (target.value || '（清空）')}</td></tr>)}</tbody></table></div>}
        {preview.plan.issues.length > 0 && <IssueTable issues={preview.plan.issues} />}
        <ProductionPasteNormalizations values={preview.plan.normalizations} />
      </div>
      <footer className="flex flex-wrap justify-end gap-2 border-t border-border px-5 py-4"><button ref={cancel} type="button" onClick={state.cancel} className="rounded-control border border-border px-4 py-2 text-sm text-text">取消</button><UiButton variant="primary" disabled={!targetCount} onClick={state.confirm}>{action}可写单元格（{targetCount}）</UiButton></footer>
    </section>
  </div>, document.body)
}

export function ProductionPasteFeedback({ state }: { state: ProductionCellPaste }) {
  return <><div data-production-paste-preview={state.excelOwner} className="my-2 flex flex-wrap items-center gap-2 text-xs text-muted" onClickCapture={(event) => { if (event.target instanceof Element && event.target.closest('[data-production-excel-trigger]')) state.beginExcel() }}><ProductionImageExcelFallback onResolve={state.completeExcel} disabled={!state.canReadExcel} /><span>先选中目标图片格；剪贴板未提供图片时，可选择原Excel的工作表和区域。</span></div>{state.preview && <PastePreview state={state} />}{state.report && <div data-production-paste-preview={state.excelOwner} className="mt-2 rounded-control border border-warning-border bg-warning-surface p-3 text-xs text-text" aria-label="粘贴处理结果">
    <div className="flex items-center justify-between gap-2"><span>本次{state.report.mode === 'fill' ? '填充' : '粘贴'}：写入草稿 {state.report.staged} 个 · 跳过 {state.report.issues.length} 个 · 相同 {state.report.unchanged} 个</span><button type="button" onClick={state.clearReport} className="shrink-0 underline" aria-label="关闭粘贴明细">关闭</button></div>
    {state.report.issues.length > 0 && <details className="mt-2"><summary className="cursor-pointer text-warning">查看跳过明细（{state.report.issues.length}）</summary><div className="mt-2"><IssueTable issues={state.report.issues} /></div></details>}
    {state.report.normalizations.length > 0 && <details className="mt-2"><summary className="cursor-pointer text-warning">查看值处理说明（{state.report.normalizations.length}）</summary><div className="mt-2"><ProductionPasteNormalizations values={state.report.normalizations} /></div></details>}
  </div>}</>
}
