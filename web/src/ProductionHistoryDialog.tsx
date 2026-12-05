import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { History, X } from 'lucide-react'
import type { ProductionHistory } from '../../shared/production-order-history'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { formatBeijingDateTime } from './dateTime'
import { LoadingStatus } from './LoadingStatus'
import { UiButton } from './UiButton'
import { ProductionHistoryValue } from './ProductionHistoryValue'
import { DocumentHistoryViewSwitch } from './DocumentHistoryViewSwitch'
import { DocumentRelationshipTree } from './DocumentRelationshipTree'

export function ProductionHistoryDialog({ recordId, recordLabel, businessId, sku, initialRelationships = false, onClose }: { recordId: string; recordLabel: string; businessId: string | null; sku: string; initialRelationships?: boolean; onClose: () => void }) {
  const [relationships, setRelationships] = useState(initialRelationships)
  const [history, setHistory] = useState<ProductionHistory | null>(null)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [retry, setRetry] = useState(0)
  const dialog = useRef<HTMLElement>(null)
  const title = useId()
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialog.current?.focus()
    const key = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape' && Array.from(document.querySelectorAll('[role="dialog"]')).at(-1) === dialog.current) {
        event.preventDefault()
        event.stopPropagation()
        closeRef.current()
      }
    }
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('keydown', key); if (previous?.isConnected) previous.focus({ preventScroll: true }) }
  }, [])
  useEffect(() => {
    if (relationships) return
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    setHistory(null)
    void requestJson<ProductionHistory>('/api/production-workspace/' + encodeURIComponent(recordId) + '/history?page=' + page, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setHistory(result) })
      .catch((reason) => { if (!controller.signal.aborted) setError(readableApiError(reason, '历史暂时无法读取，请重试。')) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [recordId, page, retry, relationships])
  const trapFocus = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Tab' || !dialog.current?.contains(event.target as Node)) return
    const controls = [...(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), [tabindex]:not([tabindex="-1"])') ?? [])].filter((node) => node.getClientRects().length)
    if (event.shiftKey && (document.activeElement === controls[0] || document.activeElement === dialog.current)) { event.preventDefault(); controls.at(-1)?.focus() }
    else if (!event.shiftKey && document.activeElement === controls.at(-1)) { event.preventDefault(); controls[0]?.focus() }
  }
  const entryCount = history?.entries.length ?? 0
  return createPortal(<div className="ui-overlay fixed inset-0 z-[100] grid place-items-center p-3 sm:p-5" onClick={(event) => { event.stopPropagation(); if (event.target === event.currentTarget) onClose() }}>
    <section ref={dialog} role="dialog" aria-modal="true" aria-labelledby={title} tabIndex={-1} onKeyDown={trapFocus} className="flex max-h-[min(90dvh,860px)] w-full max-w-5xl flex-col overflow-hidden rounded-panel border border-border bg-surface shadow-panel outline-none">
      <header className="flex items-start justify-between gap-3 border-b border-border bg-surface px-4 py-3.5 sm:px-5">
        <div className="min-w-0">
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-brand">生产记录履历</p>
          <h2 id={title} className="flex items-center gap-2 text-base font-semibold text-ink"><History size={17} aria-hidden="true" />历史</h2>
          <div className="mt-2 flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-muted">
            <span className="max-w-full truncate rounded-control bg-surface-muted px-2 py-1 font-medium text-text" title={recordLabel}>{recordLabel}</span>
            {sku && <><span aria-hidden="true" className="text-border-strong">·</span><span className="max-w-full truncate rounded-control bg-surface-muted px-2 py-1" title={sku}>SKU {sku}</span></>}
          </div>
        </div>
        <UiButton aria-label="关闭历史" onClick={onClose}><X size={16} /></UiButton>
      </header>
      <DocumentHistoryViewSwitch relationships={relationships} onChange={setRelationships} />
      {relationships && <div className="min-h-0 overflow-y-auto overscroll-contain p-3 sm:p-5">
        <DocumentRelationshipTree record={{ kind: 'production', id: recordId, businessId }} />
      </div>}
      <div hidden={relationships} className="min-h-0 overflow-y-auto bg-canvas p-3 sm:p-5">
        <div className="mb-4 flex items-start gap-2 rounded-control border border-border bg-surface px-3 py-2.5 text-xs leading-5 text-muted shadow-card">
          <History size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-brand" />
          <p>按时间从新到旧展示已保存的修改及审批操作。未保存的编辑不计入历史；早期未留存的旧值显示“未记录”。</p>
        </div>
        {loading ? <LoadingStatus>正在读取历史…</LoadingStatus> : error ? <div><p role="alert" className="mb-3 text-sm text-danger">{error}</p><UiButton onClick={() => setRetry((value) => value + 1)}>重试读取</UiButton></div> : !history?.entries.length ? <p className="py-8 text-center text-sm text-muted">暂无历史记录</p> : <ol className="space-y-3">
          {history.entries.map((entry, index) => <li key={entry.id} className="relative pl-7 sm:pl-9">
            <span aria-hidden="true" className="absolute left-[9px] top-5 h-2.5 w-2.5 rounded-full border-2 border-brand bg-surface shadow-[0_0_0_3px_#dff4ee] sm:left-[13px]" />
            {index < history.entries.length - 1 && <span aria-hidden="true" className="absolute bottom-[-12px] left-[13px] top-8 w-px bg-border-strong sm:left-[17px]" />}
            <div className="rounded-card border border-border bg-surface p-3 shadow-card sm:p-4">
              <div className="flex flex-wrap items-start gap-x-2.5 gap-y-1.5 text-sm">
                <span className={`rounded-control px-2 py-0.5 text-xs font-medium ${entry.kind === 'change' ? 'bg-brand-surface text-brand-ink' : 'bg-warning-surface text-warning'}`}>{entry.kind === 'change' ? '修改' : '审批/流程'}</span>
                <h3 className="min-w-0 flex-1 font-semibold text-ink">{entry.label}</h3>
                <time dateTime={entry.createdAt} className="order-3 w-full text-xs tabular-nums text-muted sm:order-none sm:ml-auto sm:w-auto">{formatBeijingDateTime(entry.createdAt) || '时间未记录'}</time>
              </div>
              <p className="mt-2 text-xs text-muted">操作人：<span className="font-medium text-text">{entry.actorName || '未记录'}</span></p>
              {entry.reason && <p className="mt-3 rounded-control bg-surface-muted px-3 py-2 text-sm leading-6 text-text"><span className="mr-1 text-xs font-medium text-muted">操作说明</span>{entry.reason}</p>}
              {entry.changes.length ? <div className="mt-3 overflow-hidden rounded-control border border-border"><div className="hidden grid-cols-[8rem_minmax(0,1fr)_1rem_minmax(0,1fr)] gap-3 bg-surface-muted px-3 py-2 text-xs font-medium text-muted sm:grid"><span>字段</span><span>修改前</span><span aria-hidden="true" /><span>修改后</span></div><div className="divide-y divide-border">{entry.changes.map((change) => <div key={change.label} className="grid grid-cols-1 gap-1 px-3 py-2.5 text-sm sm:grid-cols-[8rem_minmax(0,1fr)_1rem_minmax(0,1fr)] sm:gap-3"><span className="font-medium text-ink">{change.label}</span><div className="min-w-0 whitespace-pre-wrap break-words text-muted"><span className="mr-1 text-xs text-muted sm:hidden">修改前：</span><ProductionHistoryValue text={change.before} attachments={change.beforeAttachments} side="修改前" /></div><span aria-hidden="true" className="hidden text-center text-muted sm:block">→</span><div className="min-w-0 whitespace-pre-wrap break-words text-text"><span className="mr-1 text-xs text-muted sm:hidden">修改后：</span><ProductionHistoryValue text={change.after} attachments={change.afterAttachments} side="修改后" /></div></div>)}</div></div> : <p className="mt-3 text-xs text-muted">该操作未留存可展示的字段差异。</p>}
            </div>
          </li>)}
        </ol>}
      </div>
      {!relationships && <footer className="flex items-center justify-between gap-3 border-t border-border bg-surface px-3 py-2.5 text-xs text-muted sm:px-4">
        <span>{loading ? '正在读取…' : error ? '读取失败' : entryCount ? `本页 ${entryCount} 条` : '暂无记录'}</span>
        <div className="flex items-center gap-3"><span>第 {page} 页</span><UiButton size="sm" disabled={loading || page <= 1} onClick={() => setPage((value) => value - 1)}>上一页</UiButton><UiButton size="sm" disabled={loading || Boolean(error) || !history?.hasMore} onClick={() => setPage((value) => value + 1)}>下一页</UiButton></div>
      </footer>}
    </section>
  </div>, document.body)
}
