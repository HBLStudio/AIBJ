import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, UserRoundPlus } from 'lucide-react'
import { MAX_BATCH_ASSIGNMENT } from '../../shared/production-batch-assignment'
import { ApiError, requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { PersonPicker } from './PersonBadge'
import { UiButton } from './UiButton'

type Handler = { unionId: string; name: string; avatarUrl?: string | null }

export function ProductionBatchAssignment({ selectedIds, selecting, onSuccess }: { selectedIds: Set<string>; selecting: boolean; onSuccess: () => void }) {
  const [open, setOpen] = useState(false)
  const [handlers, setHandlers] = useState<Handler[]>([])
  const [handlerId, setHandlerId] = useState('')
  const [submit, setSubmit] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [loadingHandlers, setLoadingHandlers] = useState(false)
  const [loadKey, setLoadKey] = useState(0)
  const dialogRef = useRef<HTMLElement>(null)
  const busyRef = useRef(false)
  useEffect(() => {
    if (!open) return
    let active = true
    setLoadingHandlers(true)
    void requestJson<{ users?: Handler[] }>('/api/production-orders/handlers').then((result) => { if (active) { setHandlers(result.users ?? []); setError('') } }).catch((cause) => { if (active) setError(readableApiError(cause, '跟单员列表加载失败。')) }).finally(() => { if (active) setLoadingHandlers(false) })
    return () => { active = false }
  }, [open, loadKey])
  useEffect(() => {
    if (!open) return
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialogRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return
      if (event.key === 'Escape' && !busyRef.current) { event.preventDefault(); setOpen(false) }
      if (event.key !== 'Tab') return
      const controls = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), [href]') ?? [])
      const first = controls[0], last = controls[controls.length - 1]
      if (!first || !last) { event.preventDefault(); return }
      if (event.shiftKey ? document.activeElement === first || document.activeElement === dialogRef.current : document.activeElement === last || document.activeElement === dialogRef.current) { event.preventDefault(); (event.shiftKey ? last : first).focus() }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('keydown', onKeyDown); if (previous?.isConnected) previous.focus() }
  }, [open])
  const run = async () => {
    if (busyRef.current || loadingHandlers || !handlerId || !selectedIds.size || selectedIds.size > MAX_BATCH_ASSIGNMENT) return
    busyRef.current = true
    setBusy(true)
    setError('')
    try {
      await requestJson('/api/production-workspace/batch-assignment', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids: [...selectedIds], handlerId, submit }) })
      setOpen(false)
      onSuccess()
    } catch (cause) {
      setError(cause instanceof ApiError && cause.details ? `${cause.details}${cause.requestId ? `。请求 ID：${cause.requestId}` : ''}` : readableApiError(cause, '批量指派失败，请重试。'))
    } finally { busyRef.current = false; setBusy(false) }
  }
  const tooMany = selectedIds.size > MAX_BATCH_ASSIGNMENT
  return <>
    <UiButton icon={UserRoundPlus} disabled={!selectedIds.size || selecting || tooMany} title={tooMany ? `一次最多选择 ${MAX_BATCH_ASSIGNMENT} 条` : '批量选择跟单员'} onClick={() => { setError(''); setOpen(true) }}>批量选择跟单员</UiButton>
    {open && <div className="ui-overlay fixed inset-0 z-[120] grid place-items-center p-4" role="presentation" onClick={(event) => { if (event.target === event.currentTarget && !busy) setOpen(false) }}>
      <section ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="批量选择跟单员" className="w-full max-w-lg rounded-panel border border-border bg-surface p-5 shadow-panel">
        <h2 className="text-base font-semibold text-ink">批量选择跟单员（{selectedIds.size} 条）</h2>
        <div className="mt-4"><span className="mb-1 block text-sm">跟单员</span><PersonPicker options={handlers} value={handlerId} onChange={setHandlerId} disabled={busy || loadingHandlers} ariaLabel="跟单员" emptyLabel={loadingHandlers ? '正在加载…' : '请选择跟单员'} zIndex={140} /></div>
        {!loadingHandlers && handlers.length === 0 && <UiButton onClick={() => setLoadKey((key) => key + 1)}>重新加载跟单员</UiButton>}
        <div className={submit ? 'mt-4 rounded-xl border border-amber-500 bg-amber-50 p-3' : 'mt-4 rounded-xl border border-amber-300 bg-amber-50/60 p-3'}>
          <label className="flex cursor-pointer items-start gap-2.5 text-sm font-semibold text-amber-950">
            <input type="checkbox" aria-label="同时提交并进入下一环节" aria-describedby="batch-assignment-submit-help" className="mt-0.5 size-4 shrink-0 accent-amber-700" checked={submit} disabled={busy} onChange={(event) => setSubmit(event.target.checked)} />
            <AlertTriangle size={17} aria-hidden="true" className="mt-0.5 shrink-0 text-amber-700" />
            <span className="flex min-w-0 flex-wrap items-center gap-2">
              <span>同时提交并进入下一环节</span>
              <span className="rounded-full bg-amber-200 px-2 py-0.5 text-[11px] font-bold text-amber-950">重要操作</span>
            </span>
          </label>
          <p id="batch-assignment-submit-help" aria-live="polite" aria-atomic="true" className="ml-[2.1rem] mt-1.5 text-xs leading-5 text-amber-900">
            {submit
              ? '已选择批量推进：所选生产单将整批校验，通过后按各单资料进入对应下一环节；任一单资料不全或不可操作，整批都不会提交。'
              : '勾选后会提交所选生产单并推进流程；任一单资料不全或不可操作，整批都会失败。只需保存跟单员时，请保持未勾选。'}
          </p>
        </div>
        {error && <p role="alert" className="mt-3 max-h-48 overflow-auto whitespace-pre-wrap text-sm text-danger">{error}</p>}
        <footer className="mt-5 flex justify-end gap-2 border-t border-border pt-4"><UiButton disabled={busy} onClick={() => setOpen(false)}>取消</UiButton><UiButton variant="primary" disabled={busy || loadingHandlers || !handlerId} onClick={() => void run()}>{busy ? '处理中…' : submit ? '保存并提交' : '保存'}</UiButton></footer>
      </section>
    </div>}
  </>
}
