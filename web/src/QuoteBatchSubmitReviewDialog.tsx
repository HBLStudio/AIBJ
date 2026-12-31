import { useEffect, useRef, useState } from 'react'
import { Send, X } from 'lucide-react'
import { QuoteAssigneePicker, type QuoteAssigneeOption } from './QuoteAssigneePicker'
import { UiButton } from './UiButton'

export type BatchSubmitReviewAssignee = QuoteAssigneeOption

export type BatchSubmitReviewItem = {
  recordId: string
  item: string
  customer: string
  style: string
  material: string
  status: string
  targetUnionId: string
  targetName: string
}

export type BatchSubmitReviewResult = {
  submittedIds: string[]
  failures: Array<{ recordId: string; message: string }>
}

type QuoteBatchSubmitReviewDialogProps = {
  items: BatchSubmitReviewItem[]
  assignees: BatchSubmitReviewAssignee[]
  defaultUnionId: string
  excludedCount: number
  urgent?: boolean
  single?: boolean
  onClose: () => void
  onSubmit: (items: BatchSubmitReviewItem[], targetUnionId: string, urgent: boolean) => Promise<BatchSubmitReviewResult>
}

export function QuoteBatchSubmitReviewDialog({ items, assignees, defaultUnionId, excludedCount, urgent = false, single = false, onClose, onSubmit }: QuoteBatchSubmitReviewDialogProps) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<BatchSubmitReviewResult | null>(null)
  const [targetUnionId, setTargetUnionId] = useState(defaultUnionId)
  const dialogRef = useRef<HTMLElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const busyRef = useRef(false)

  const close = () => { if (!busy) onClose() }

  useEffect(() => { busyRef.current = busy }, [busy])

  useEffect(() => {
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeButtonRef.current?.focus()
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || busyRef.current) return
      event.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      if (previousFocusRef.current?.isConnected) previousFocusRef.current.focus()
    }
  }, [onClose])

  const submit = async () => {
    if (busy || result) return
    setBusy(true)
    try {
      if (!targetUnionId) return
      const submitted = await onSubmit(items, targetUnionId, urgent)
      if (submitted.failures.length === 0 && submitted.submittedIds.length === items.length) {
        onClose()
      } else {
        setResult(submitted)
      }
    } finally {
      setBusy(false)
    }
  }

  const successful = result?.submittedIds.length ?? 0
  const failed = result?.failures.length ?? 0
  const complete = Boolean(result)
  const action = `${single ? '' : '批量'}${urgent ? '加急提交' : '提交审核'}`
  return <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) close() }}>
    <section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="batch-submit-review-title" className="ui-dialog w-full max-w-2xl overflow-hidden rounded-xl border border-border bg-white shadow-2xl">
      <header className="flex items-start justify-between gap-4 border-b border-border-subtle px-5 py-4">
        <div><h2 id="batch-submit-review-title" className="text-base font-semibold text-ink">{complete ? `${single ? '' : '批量'}${urgent ? '加急' : ''}提交结果` : `确认${action}`}</h2><p className="mt-1 text-sm text-muted">{complete ? `已成功提交 ${successful} 条${failed ? `，${failed} 条未提交` : ''}。` : single ? `本单将${urgent ? '加急' : ''}提交给所选报价员。` : `以下 ${items.length} 条记录将统一${urgent ? '加急' : ''}提交给所选报价员。`}</p></div>
        <button ref={closeButtonRef} type="button" aria-label="关闭弹窗" onClick={close} disabled={busy} className="grid size-8 shrink-0 place-items-center rounded-md text-muted hover:bg-surface-muted disabled:opacity-50"><X size={17} /></button>
      </header>
      <div className="px-5 py-4">
        {!complete && excludedCount > 0 && <p className="mb-3 rounded-md border border-warning-border bg-warning-surface px-3 py-2 text-sm text-[#8a5b13]">已排除 {excludedCount} 条：识别未完成、状态不符、当前无权操作，或没有可用报价员。</p>}
        {complete && failed > 0 && <div role="alert" className="mb-3 rounded-md border border-danger-border bg-danger-surface px-3 py-2 text-sm text-danger"><p>未提交的记录可以刷新列表后重试。</p>{result?.failures.map((failure) => <p key={failure.recordId} className="mt-1 truncate">{failure.recordId}：{failure.message}</p>)}</div>}
        {!complete && <label className="mb-3 block"><span className="mb-1.5 block text-sm font-medium text-text">统一接收报价员</span><QuoteAssigneePicker value={targetUnionId} options={assignees} defaultUnionId={defaultUnionId} onChange={setTargetUnionId} disabled={busy} triggerAriaLabel="统一接收报价员" listAriaLabel="统一选择报价员" /></label>}
        <div className="overflow-hidden rounded-md border border-border-subtle"><div className="grid grid-cols-[minmax(0,1.6fr)_minmax(90px,.8fr)_minmax(100px,.8fr)] gap-3 bg-surface-muted px-3 py-2 text-xs font-medium text-muted"><span>报价记录</span><span>状态</span><span>接收报价员</span></div><div className="max-h-72 divide-y divide-border-subtle overflow-y-auto">{items.map((item) => <div key={item.recordId} className="grid grid-cols-[minmax(0,1.6fr)_minmax(90px,.8fr)_minmax(100px,.8fr)] items-center gap-3 px-3 py-3 text-sm"><div className="min-w-0"><p className="truncate font-medium text-ink" title={item.item}>{item.item}</p><p className="mt-0.5 truncate text-xs text-muted" title={`${item.customer} · ${item.style} · ${item.material}`}>{item.customer} · {item.style || '未填写'} · {item.material || '未填写'}</p></div><span className="text-text">{item.status}</span><span className="truncate text-text" title={assignees.find((user) => user.unionId === targetUnionId)?.name ?? item.targetName}>{assignees.find((user) => user.unionId === targetUnionId)?.name ?? item.targetName}</span></div>)}</div></div>
      </div>
      <footer className="flex justify-end gap-2 border-t border-border-subtle bg-surface-muted px-5 py-4">
        {complete ? <UiButton type="button" onClick={onClose} variant="primary" size="md">完成</UiButton> : <><button type="button" disabled={busy} onClick={close} className="h-9 rounded-md border border-border bg-white px-4 text-sm font-semibold text-muted hover:bg-surface-muted disabled:opacity-50">取消</button><UiButton type="button" disabled={busy || !targetUnionId} onClick={() => void submit()} className="inline-flex h-9 items-center gap-1.5 rounded-md bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-50" variant="primary" size="md"><Send size={15} />{busy ? '提交中...' : `确认${urgent ? '加急' : ''}提交 ${items.length} 条`}</UiButton></>}
      </footer>
    </section>
  </div>
}
