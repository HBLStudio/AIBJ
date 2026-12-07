import { useEffect, useRef, useState } from 'react'
import { ArrowRightLeft, Check, RotateCcw, X } from 'lucide-react'
import { QuoteAssigneePicker, type QuoteAssigneeOption } from './QuoteAssigneePicker'
import { UiButton } from './UiButton'
import { displayQuoteStatus } from '../../shared/workspace-status-labels'

export type BatchQuoteReviewItem = {
  recordId: string
  item: string
  customer: string
  style: string
  material: string
  status: string
}

export type BatchQuoteReviewAction = 'approve' | 'return' | 'transfer'
export type BatchQuoteReviewAssignee = QuoteAssigneeOption
export type BatchQuoteReviewResult = { processedIds: string[]; failures: Array<{ recordId: string; message: string }> }

type Props = {
  items: BatchQuoteReviewItem[]
  excludedCount: number
  assignees: BatchQuoteReviewAssignee[]
  defaultUnionId: string
  onClose: () => void
  onSubmit: (items: BatchQuoteReviewItem[], action: BatchQuoteReviewAction, reason: string, targetUnionId: string) => Promise<BatchQuoteReviewResult>
}

export function QuoteBatchReviewDialog({ items, excludedCount, assignees, defaultUnionId, onClose, onSubmit }: Props) {
  const [action, setAction] = useState<BatchQuoteReviewAction>('approve')
  const [reason, setReason] = useState('')
  const [targetUnionId, setTargetUnionId] = useState(defaultUnionId)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<BatchQuoteReviewResult | null>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const busyRef = useRef(false)
  useEffect(() => { busyRef.current = busy }, [busy])
  useEffect(() => { if (action === 'transfer') setTargetUnionId('') }, [action])
  useEffect(() => {
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeButtonRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape' && !busyRef.current) { event.preventDefault(); onClose() } }
    window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('keydown', onKeyDown); if (previousFocusRef.current?.isConnected) previousFocusRef.current.focus() }
  }, [onClose])

  const complete = Boolean(result)
  const submit = async () => {
    if (busy || result || ((action === 'return' || action === 'transfer') && !reason.trim()) || (action === 'transfer' && !targetUnionId)) return
    setBusy(true)
    try { setResult(await onSubmit(items, action, reason.trim(), targetUnionId)) } finally { setBusy(false) }
  }
  const successful = result?.processedIds.length ?? 0
  const failed = result?.failures.length ?? 0
  return <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose() }}>
    <section role="dialog" aria-modal="true" aria-labelledby="batch-review-title" className="ui-dialog w-full max-w-2xl overflow-hidden rounded-xl border border-border bg-white shadow-2xl">
      <header className="flex items-start justify-between gap-4 border-b border-border-subtle px-5 py-4"><div><h2 id="batch-review-title" className="text-base font-semibold text-ink">{complete ? '批量审核结果' : '批量审核报价'}</h2><p className="mt-1 text-sm text-muted">{complete ? `已处理 ${successful} 条${failed ? `，${failed} 条失败` : ''}。` : `以下 ${items.length} 条报价将执行同一种审批动作。`}</p></div><button ref={closeButtonRef} type="button" aria-label="关闭弹窗" onClick={() => { if (!busy) onClose() }} disabled={busy} className="grid size-8 place-items-center rounded-md text-muted hover:bg-surface-muted disabled:opacity-50"><X size={17} /></button></header>
      <div className="space-y-3 px-5 py-4">
        {!complete && excludedCount > 0 && <p className="rounded-md border border-warning-border bg-warning-surface px-3 py-2 text-sm text-[#8a5b13]">已排除 {excludedCount} 条：仅“报价核算中”状态且当前报价员有权限的记录可以审核。</p>}
        {complete && failed > 0 && <div role="alert" className="rounded-md border border-danger-border bg-danger-surface px-3 py-2 text-sm text-danger"><p>失败记录可刷新后重试。</p>{result?.failures.map((failure) => <p key={failure.recordId} className="mt-1 truncate">{failure.recordId}：{failure.message}</p>)}</div>}
        {!complete && <><div className="grid grid-cols-3 gap-2" role="group" aria-label="选择审批动作"><button type="button" aria-pressed={action === 'approve'} onClick={() => { setAction('approve'); setReason('') }} className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-md border text-sm font-semibold ${action === 'approve' ? 'border-brand bg-[#e9f8f2] text-brand' : 'border-border text-muted hover:border-brand-soft'}`}><Check size={15} />通过</button><button type="button" aria-pressed={action === 'return'} onClick={() => setAction('return')} className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-md border text-sm font-semibold ${action === 'return' ? 'border-warning-border bg-warning-surface text-warning' : 'border-border text-muted hover:border-warning-border'}`}><RotateCcw size={15} />退回</button><button type="button" aria-pressed={action === 'transfer'} onClick={() => setAction('transfer')} className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-md border text-sm font-semibold ${action === 'transfer' ? 'border-focus bg-[#f1faf7] text-text' : 'border-border text-muted hover:border-brand-soft'}`}><ArrowRightLeft size={15} />转交</button></div>{action === 'transfer' && <><label className="block text-sm text-text"><span>转交报价员</span><QuoteAssigneePicker value={targetUnionId} options={assignees} defaultUnionId={defaultUnionId} onChange={setTargetUnionId} disabled={busy} triggerAriaLabel="转交报价员" /></label><label className="block text-sm text-text"><span>转交说明（必填，所有记录共用）</span><textarea autoFocus value={reason} onChange={(event) => setReason(event.target.value)} maxLength={2000} rows={3} placeholder="请输入转交说明，提交后会保存到评论区" className="mt-1.5 w-full resize-y rounded-md border border-border px-3 py-2 text-sm leading-6 text-ink outline-none focus:border-brand-soft focus:ring-2 focus:ring-brand-surface-hover" /></label></>}{action === 'return' && <label className="block text-sm text-text"><span>退回备注（必填，所有记录共用）</span><textarea autoFocus value={reason} onChange={(event) => setReason(event.target.value)} maxLength={2000} rows={3} placeholder="请输入退回原因，提交后会保存到评论区" className="mt-1.5 w-full resize-y rounded-md border border-border px-3 py-2 text-sm leading-6 text-ink outline-none focus:border-brand-soft focus:ring-2 focus:ring-brand-surface-hover" /></label>}</>}
        <div className="overflow-hidden rounded-md border border-border-subtle"><div className="grid grid-cols-[minmax(0,1.8fr)_minmax(90px,.8fr)] gap-3 bg-surface-muted px-3 py-2 text-xs font-medium text-muted"><span>报价记录</span><span>状态</span></div><div className="max-h-72 divide-y divide-border-subtle overflow-y-auto">{items.map((item) => <div key={item.recordId} className="grid grid-cols-[minmax(0,1.8fr)_minmax(90px,.8fr)] items-center gap-3 px-3 py-3 text-sm"><div className="min-w-0"><p className="truncate font-medium text-ink" title={item.item}>{item.item}</p><p className="mt-0.5 truncate text-xs text-muted" title={`${item.customer} · ${item.style} · ${item.material}`}>{item.customer} · {item.style || '未填写'} · {item.material || '未填写'}</p></div><span className="text-text">{displayQuoteStatus(item.status)}</span></div>)}</div></div>
      </div>
      <footer className="flex justify-end gap-2 border-t border-border-subtle bg-surface-muted px-5 py-4">{complete ? <UiButton type="button" onClick={onClose} variant="primary" size="md">完成</UiButton> : <><button type="button" disabled={busy} onClick={onClose} className="h-9 rounded-md border border-border bg-white px-4 text-sm font-semibold text-muted">取消</button><UiButton type="button" disabled={busy || ((action === 'return' || action === 'transfer') && !reason.trim()) || (action === 'transfer' && !targetUnionId)} onClick={() => void submit()} className="px-4" variant={action === 'return' ? 'warning' : 'primary'} size="md" icon={Check} iconSize={15}>{busy ? '处理中...' : `确认${action === 'return' ? '退回' : action === 'transfer' ? '转交' : '通过'} ${items.length} 条`}</UiButton></>}</footer>
    </section>
  </div>
}
