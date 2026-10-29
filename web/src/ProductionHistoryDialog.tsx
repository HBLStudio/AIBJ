import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { History, X } from 'lucide-react'
import type { ProductionHistory } from '../../shared/production-order-history'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { formatBeijingDateTime } from './dateTime'
import { LoadingStatus } from './LoadingStatus'
import { UiButton } from './UiButton'

export function ProductionHistoryDialog({ recordId, recordLabel, sku, onClose }: { recordId: string; recordLabel: string; sku: string; onClose: () => void }) {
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
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    setHistory(null)
    void requestJson<ProductionHistory>('/api/production-workspace/' + encodeURIComponent(recordId) + '/history?page=' + page, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setHistory(result) })
      .catch((reason) => { if (!controller.signal.aborted) setError(readableApiError(reason, '历史暂时无法读取，请重试。')) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [recordId, page, retry])
  const trapFocus = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Tab') return
    const controls = [...(dialog.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])].filter((node) => node.getClientRects().length)
    if (event.shiftKey && (document.activeElement === controls[0] || document.activeElement === dialog.current)) { event.preventDefault(); controls.at(-1)?.focus() }
    else if (!event.shiftKey && document.activeElement === controls.at(-1)) { event.preventDefault(); controls[0]?.focus() }
  }
  return createPortal(<div className="ui-overlay fixed inset-0 z-[100] grid place-items-center p-3 sm:p-5" onClick={(event) => { event.stopPropagation(); if (event.target === event.currentTarget) onClose() }}>
    <section ref={dialog} role="dialog" aria-modal="true" aria-labelledby={title} tabIndex={-1} onKeyDown={trapFocus} className="flex max-h-[90dvh] w-full max-w-4xl flex-col overflow-hidden rounded-panel border border-border bg-surface shadow-panel outline-none">
      <header className="flex items-center justify-between gap-3 border-b border-border p-4">
        <div className="min-w-0"><h2 id={title} className="flex items-center gap-2 font-semibold text-ink"><History size={17} />历史</h2><p className="mt-1 truncate text-xs text-muted">{recordLabel}{sku ? ' · ' + sku : ''}</p></div>
        <UiButton aria-label="关闭历史" onClick={onClose}><X size={16} /></UiButton>
      </header>
      <div className="min-h-0 overflow-y-auto p-4 sm:p-5">
        <p className="mb-4 text-xs leading-5 text-muted">按时间从新到旧展示已保存的修改及审批操作。未保存的编辑不计入历史；早期未留存的旧值显示“未记录”。</p>
        {loading ? <LoadingStatus>正在读取历史…</LoadingStatus> : error ? <div><p role="alert" className="mb-3 text-sm text-danger">{error}</p><UiButton onClick={() => setRetry((value) => value + 1)}>重试读取</UiButton></div> : !history?.entries.length ? <p className="py-8 text-center text-sm text-muted">暂无历史记录</p> : <ol className="space-y-4">
          {history.entries.map((entry) => <li key={entry.id} className="rounded-control border border-border p-3 sm:p-4">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm"><span className="rounded bg-[#edf7f3] px-2 py-0.5 text-xs text-[#087f68]">{entry.kind === 'change' ? '修改' : '审批/流程'}</span><h3 className="font-medium text-ink">{entry.label}</h3><span className="text-muted">{entry.actorName}</span><time dateTime={entry.createdAt} className="ml-auto text-xs tabular-nums text-muted">{formatBeijingDateTime(entry.createdAt) || '时间未记录'}</time></div>
            {entry.reason && <p className="mt-3 whitespace-pre-wrap break-words text-sm text-ink">操作说明：{entry.reason}</p>}
            {entry.changes.length ? <div className="mt-3 space-y-2">{entry.changes.map((change) => <div key={change.label} className="grid grid-cols-1 gap-1 border-t border-border pt-2 text-sm sm:grid-cols-[8rem_minmax(0,1fr)_1rem_minmax(0,1fr)] sm:gap-3"><span className="font-medium text-ink">{change.label}</span><span className="whitespace-pre-wrap break-words text-muted"><span className="text-xs sm:hidden">修改前：</span>{change.before}</span><span aria-hidden="true" className="hidden text-muted sm:inline">→</span><span className="whitespace-pre-wrap break-words text-ink"><span className="text-xs sm:hidden">修改后：</span>{change.after}</span></div>)}</div> : <p className="mt-3 text-xs text-muted">该操作未留存可展示的字段差异。</p>}
          </li>)}
        </ol>}
      </div>
      <footer className="flex items-center justify-end gap-3 border-t border-border p-3 text-xs text-muted">
        <UiButton size="sm" disabled={loading || page <= 1} onClick={() => setPage((value) => value - 1)}>上一页</UiButton><span>第 {page} 页</span><UiButton size="sm" disabled={loading || Boolean(error) || !history?.hasMore} onClick={() => setPage((value) => value + 1)}>下一页</UiButton>
      </footer>
    </section>
  </div>, document.body)
}
