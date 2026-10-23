import { useEffect, useRef, useState } from 'react'
import { Copy, X } from 'lucide-react'
import { UiButton } from './UiButton'

export type BatchSyncTarget = {
  recordId: string
  item: string
  customer: string
  material: string
  style: string
}

export type BatchSyncResult = {
  syncedIds: string[]
  failures: Array<{ recordId: string; message: string }>
}

export function QuoteBatchSyncConfirmDialog({
  sourceRecordId,
  sourceLabel = '来源报价',
  targets,
  onClose,
  onSubmit,
  title = '确认批量同步报价',
  completeTitle = '批量同步结果',
  targetHeading = '目标报价',
  description,
}: {
  sourceRecordId: string
  sourceLabel?: string
  targets: BatchSyncTarget[]
  onClose: () => void
  onSubmit: (targets: BatchSyncTarget[], sourceRecordId: string) => Promise<BatchSyncResult>
  title?: string
  completeTitle?: string
  targetHeading?: string
  description?: string
}) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<BatchSyncResult | null>(null)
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
      setResult(await onSubmit(targets, sourceRecordId))
    } finally {
      setBusy(false)
    }
  }

  const complete = Boolean(result)
  const failed = result?.failures.length ?? 0
  return <div className="ui-overlay fixed inset-0 z-[61] flex items-center justify-center p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) close() }}>
    <section role="dialog" aria-modal="true" aria-labelledby="batch-sync-title" className="ui-dialog w-full max-w-2xl overflow-hidden rounded-xl border border-[#dce5e6] bg-white shadow-2xl">
      <header className="flex items-start justify-between gap-4 border-b border-[#e5ebec] px-5 py-4">
        <div><h2 id="batch-sync-title" className="text-base font-semibold text-[#2a3c45]">{complete ? completeTitle : title}</h2><p className="mt-1 text-sm text-[#607078]">{complete ? `已成功同步 ${result?.syncedIds.length ?? 0} 条${failed ? `，${failed} 条未同步` : ''}。` : description ?? `将来源倒模重量、适用明细（含倒模费）同步到以下 ${targets.length} 条报价，并追加报价员备注和有权查看的私密备注，保留原有备注；失效的半成品工费等保留各报价自己的。客户、规格、银价金价和银值金值不会覆盖。`}</p></div>
        <button ref={closeButtonRef} type="button" aria-label="关闭弹窗" disabled={busy} onClick={close} className="grid size-8 shrink-0 place-items-center rounded-md text-[#607078] hover:bg-[#f3f6f5] disabled:opacity-50"><X size={17} /></button>
      </header>
      <div className="px-5 py-4">
        <div className="mb-3 rounded-md border border-[#b9d8cf] bg-[#eef8f5] px-3 py-2 text-sm text-[#40525b]"><span className="mr-2 text-[#607078]">{sourceLabel}</span><span className="font-mono text-xs">{sourceRecordId}</span></div>
        {complete && failed > 0 && <div role="alert" className="mb-3 rounded-md border border-[#f4c8be] bg-[#fff7f5] px-3 py-2 text-sm text-[#a94a36]"><p>未同步的记录可刷新列表后重新操作。</p>{result?.failures.map((failure) => <p key={failure.recordId} className="mt-1 truncate">{failure.recordId}：{failure.message}</p>)}</div>}
        <div className="overflow-hidden rounded-md border border-[#e5ebec]"><div className="grid grid-cols-[minmax(0,1.6fr)_minmax(100px,.7fr)_minmax(100px,.7fr)] gap-3 bg-[#f8fafb] px-3 py-2 text-xs font-medium text-[#607078]"><span>{targetHeading}</span><span>材质</span><span>款式</span></div><div className="max-h-72 divide-y divide-[#edf1f2] overflow-y-auto">{targets.map((target) => <div key={target.recordId} className="grid grid-cols-[minmax(0,1.6fr)_minmax(100px,.7fr)_minmax(100px,.7fr)] items-center gap-3 px-3 py-3 text-sm"><div className="min-w-0"><p className="truncate font-medium text-[#2a3c45]" title={target.item}>{target.item}</p><p className="mt-0.5 truncate font-mono text-xs text-[#607078]" title={`${target.customer} · ${target.recordId}`}>{target.customer} · {target.recordId}</p></div><span className="text-[#52645c]">{target.material}</span><span className="text-[#52645c]">{target.style}</span></div>)}</div></div>
      </div>
      <footer className="flex justify-end gap-2 border-t border-[#e5ebec] bg-[#fbfdfc] px-5 py-4">
        {complete ? <UiButton type="button" onClick={onClose} variant="primary" size="md">完成</UiButton> : <><button type="button" disabled={busy} onClick={close} className="h-9 rounded-md border border-[#dce5e6] bg-white px-4 text-sm font-semibold text-[#607078] hover:bg-[#f4f7f6] disabled:opacity-50">取消</button><UiButton type="button" disabled={busy} onClick={() => void submit()} className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[#087f68] px-4 text-sm font-semibold text-white hover:bg-[#066b58] disabled:cursor-not-allowed disabled:opacity-50" variant="primary" size="md"><Copy size={15} />{busy ? '同步中...' : `确认同步 ${targets.length} 条`}</UiButton></>}
      </footer>
    </section>
  </div>
}
