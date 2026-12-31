import { lazy, Suspense, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { AlertCircle, CheckCircle2, Send, X } from 'lucide-react'
import { requestJson } from './apiClient'
import { readableProductionOrderError } from './productionOrderErrors'
import { assertProductionBatchSubmitLatest, productionBatchSubmitInput, productionBatchSubmitLabel, productionBatchSubmitPlan, validateProductionBatchSubmit, type ProductionBatchSubmitItem as Item, type ProductionBatchSubmitMode } from './productionBatchSubmit'
import { assertProductionListAction } from './productionListAction'
import type { ProductionDetail } from './productionWorkspaceTypes'
import { UiButton } from './UiButton'
import { ProductionBatchSubmitCard } from './ProductionBatchSubmitCard'
import { ImagePreviewProvider } from './ImagePreview'

const ProductionListActionDialog = lazy(() => import('./ProductionListActionDialog'))

export default function ProductionBatchSubmitDialog({ ids, mode, singleRecord = false, resubmissionAttempts, onClose, onSaved }: { ids: string[]; mode: ProductionBatchSubmitMode; singleRecord?: boolean; resubmissionAttempts: Map<string, string>; onClose: () => void; onSaved: () => Promise<unknown> }) {
  const title = useId()
  const dialog = useRef<HTMLElement>(null)
  const lock = useRef(false)
  const [items, setItems] = useState<Item[]>(() => ids.map(id => ({ id, resubmissionKey: resubmissionAttempts.get(id) ?? crypto.randomUUID(), resubmissionPending: mode === 'resubmit' && resubmissionAttempts.has(id), result: '', reason: '', quantity: '', state: 'pending' })))
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [attempted, setAttempted] = useState(false)
  const [refreshError, setRefreshError] = useState('')
  const [readAttempt, setReadAttempt] = useState(0)
  const [editingItem, setEditingItem] = useState<Item | null>(null)
  const inlineSubmitted = useRef(false)
  useEffect(() => {
    const previous = document.documentElement.style.overflow
    document.documentElement.style.overflow = 'hidden'
    return () => { document.documentElement.style.overflow = previous }
  }, [])
  useEffect(() => {
    let active = true
    const read = async () => {
      setLoading(true)
      // Bound reads as well as writes; a large selection must not flood the API.
      for (const id of ids) {
        if (!active) return
        try {
          const detail = await requestJson<ProductionDetail>('/api/production-workspace/' + encodeURIComponent(id))
          if (!active) return
          setItems(current => current.map(item => item.id === id ? { ...item, businessId: detail.businessId, sku: detail.sku } : item))
          const plan = productionBatchSubmitPlan(detail, mode)
          if (active) setItems(current => current.map(item => item.id === id && !item.plan ? { ...item, plan, error: undefined } : item))
        } catch (cause) {
          if (active) setItems(current => current.map(item => item.id === id && !item.plan ? { ...item, error: readableProductionOrderError(cause, '读取失败，请重试。') } : item))
        }
      }
      if (active) {
        setLoading(false)
        requestAnimationFrame(() => {
          if (dialog.current && !dialog.current.contains(document.activeElement)) dialog.current.focus()
        })
      }
    }
    void read()
    return () => { active = false }
  }, [ids, mode, readAttempt])
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialog.current?.focus()
    return () => {
      if (!previous?.isConnected) return
      if (previous.matches(':disabled')) previous.closest<HTMLElement>('[data-production-batch-submit]')?.focus()
      else previous.focus()
    }
  }, [])
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  useEffect(() => {
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape' && !lock.current && Array.from(document.querySelectorAll('[role="dialog"]')).at(-1) === dialog.current && !document.querySelector('[role="listbox"], [role="menu"]')) onCloseRef.current()
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [])
  const update = (id: string, patch: Partial<Item>) => setItems(current => current.map(item => item.id === id ? { ...item, ...patch } : item))
  const openItem = (item: Item) => { inlineSubmitted.current = false; setEditingItem(item) }
  const closeItem = () => {
    const original = editingItem
    setEditingItem(null)
    requestAnimationFrame(() => dialog.current?.focus())
    if (!original?.plan || inlineSubmitted.current) return
    setLoading(true)
    void (async () => {
      try {
        const detail = await requestJson<ProductionDetail>('/api/production-workspace/' + encodeURIComponent(original.id))
        assertProductionListAction(detail, original.plan!.task.action, original.plan!.detail.status)
        update(original.id, { plan: productionBatchSubmitPlan(detail, mode), businessId: detail.businessId, sku: detail.sku, error: undefined })
      } catch (cause) {
        update(original.id, { error: readableProductionOrderError(cause, '重新读取失败，请关闭后重新核对。') })
      } finally {
        setLoading(false)
        requestAnimationFrame(() => dialog.current?.focus())
      }
    })()
  }
  const close = () => { if (!lock.current) onClose() }
  const trap = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') { event.stopPropagation(); close() }
    if (event.key !== 'Tab') return
    const controls = [...dialog.current!.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])')].filter(node => node.getClientRects().length)
    if (!controls.length) { event.preventDefault(); return }
    if (event.shiftKey && (document.activeElement === controls[0] || document.activeElement === dialog.current)) { event.preventDefault(); controls.at(-1)?.focus() }
    else if (!event.shiftKey && document.activeElement === controls.at(-1)) { event.preventDefault(); controls[0]?.focus() }
  }
  const run = async () => {
    if (lock.current || loading) return
    const pending = items.filter(item => item.plan && item.state !== 'success')
    if (pending.length && pending.every(item => validateProductionBatchSubmit(item.plan!, productionBatchSubmitInput(item.plan!, item.result, item.reason, item.quantity, item.needsMold ?? null, item.needsProductImages ?? null)))) {
      openItem(pending[0]); return
    }
    lock.current = true; setBusy(true); setAttempted(true); setRefreshError('')
    let successful = false
    try {
      for (const item of items) {
        if (!item.plan || item.state === 'success') continue
        const plan = item.plan
        const input = productionBatchSubmitInput(plan, item.result, item.reason, item.quantity, item.needsMold ?? null, item.needsProductImages ?? null)
        try {
          const validation = validateProductionBatchSubmit(plan, input)
          if (validation) throw new Error(validation)
          const url = '/api/production-workspace/' + encodeURIComponent(item.id)
          const latest = await requestJson<ProductionDetail>(url)
          assertProductionBatchSubmitLatest(plan, latest)
          const latestError = validateProductionBatchSubmit(productionBatchSubmitPlan(latest, mode), input)
          if (latestError) throw new Error(latestError)
          const resubmit = plan.task.action === 'resubmit'
          if (resubmit) { resubmissionAttempts.set(item.id, item.resubmissionKey); update(item.id, { resubmissionPending: true }) }
          await requestJson(url + (resubmit ? '/resubmit' : '/actions'), {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(resubmit ? { idempotencyKey: item.resubmissionKey } : input),
          })
          if (resubmit) resubmissionAttempts.delete(item.id)
          successful = true
          update(item.id, { state: 'success', error: undefined })
        } catch (cause) {
          update(item.id, { state: 'failed', error: readableProductionOrderError(cause, '提交未确认成功，请核对后重试。') })
        }
      }
    } finally {
      // Refresh failures must never turn a confirmed write into a retryable failure.
      if (successful) {
        try { await onSaved() } catch { setRefreshError('提交结果已保留，列表刷新失败。请关闭后刷新列表，不要重复提交成功项。') }
      }
      lock.current = false; setBusy(false)
    }
  }
  const succeeded = items.filter(item => item.state === 'success').length
  const remaining = items.filter(item => item.plan && item.state !== 'success').length
  const ready = items.filter(item => item.plan && item.state !== 'success' && !validateProductionBatchSubmit(item.plan, productionBatchSubmitInput(item.plan, item.result, item.reason, item.quantity, item.needsMold ?? null, item.needsProductImages ?? null))).length
  if (editingItem?.plan) return <Suspense fallback={<div role="status" className="ui-overlay fixed inset-0 z-[100] grid place-items-center bg-surface/80">正在打开本单办理…</div>}><ProductionListActionDialog record={editingItem.plan.detail} task={editingItem.plan.task} resubmission={mode === 'resubmit' ? { key: editingItem.resubmissionKey, assertLatest: latest => assertProductionBatchSubmitLatest(editingItem.plan!, latest), onAttempt: () => { resubmissionAttempts.set(editingItem.id, editingItem.resubmissionKey); update(editingItem.id, { resubmissionPending: true }) } } : undefined} onClose={closeItem} onSaved={onSaved} onSubmitted={() => { inlineSubmitted.current = true; resubmissionAttempts.delete(editingItem.id); setAttempted(true); update(editingItem.id, { state: 'success', error: undefined }) }} /></Suspense>
  return <ImagePreviewProvider hoverZIndex={110} viewerZIndex={120}>{createPortal(<div className="ui-overlay fixed inset-0 z-[100] grid place-items-center p-3 sm:p-5" onClick={event => { event.stopPropagation(); if (event.target === event.currentTarget) close() }}>
    <section ref={dialog} role="dialog" aria-modal="true" aria-labelledby={title} tabIndex={-1} onKeyDown={trap} className="flex max-h-[90dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-panel outline-none">
      <header className="flex shrink-0 items-center justify-between gap-4 border-b border-border px-5 py-4">
        <div className="flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-xl bg-brand-surface text-brand"><Send size={20} /></span>
          <div>
            <h2 id={title} className="text-base font-semibold text-ink">{productionBatchSubmitLabel(mode, singleRecord)}</h2>
            <p className="mt-1 text-sm text-muted">{singleRecord ? '仅处理当前单据，将核对单据状态和所需资料。' : '已勾选 ' + ids.length + ' 条生产单，包含其他页的勾选。'}</p>
          </div>
        </div>
        <UiButton aria-label={mode === 'resubmit' ? '关闭重新提交已作废生产单' : '关闭按当前环节提交生产单'} disabled={busy} onClick={close}><X size={16} /></UiButton>
      </header>
      <div className="shrink-0 border-b border-border bg-surface-muted/60 px-5 py-3"><div aria-label="批量提交统计" className="flex flex-wrap gap-x-6 gap-y-2 text-sm"><span className="inline-flex items-center gap-1.5 text-brand"><Send size={15} />可提交 <strong>{ready}</strong></span><span className="inline-flex items-center gap-1.5 text-warning"><AlertCircle size={15} />待处理 <strong>{ids.length - succeeded - ready}</strong></span><span className="inline-flex items-center gap-1.5 text-muted"><CheckCircle2 size={15} />已成功 <strong>{succeeded}</strong></span></div><p className="mt-2 text-sm leading-6 text-muted">{mode === 'resubmit' ? '仅处理已作废且有再次提交权限的生产单。保留原作废单及历史记录，创建新生产单并重新办理流程。' : '缺资料可点「补充并提交」，完成后回到本清单继续。'}</p></div>
      <div className="min-h-0 space-y-3 overflow-y-auto bg-surface-muted/40 p-4 sm:p-5">
        {loading && <p role="status" className="text-sm text-muted">正在逐单核对资料…</p>}
        {attempted && <p role="status" className="text-sm text-brand">已成功 {succeeded} 条，未成功 {ids.length - succeeded} 条。成功项不会再次提交。</p>}
        {items.map(item => <ProductionBatchSubmitCard key={item.id} item={item} busy={busy || loading} onChange={patch => update(item.id, patch)} onOpen={() => openItem(item)} />)}
        {refreshError && <p role="alert" className="text-danger">{refreshError}</p>}
      </div>
      <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border bg-surface px-5 py-4">
        <p className="mr-auto text-sm text-muted">{busy ? '正在逐单提交，请稍候' : ready ? `${ready} 条资料已齐，可直接提交` : remaining ? '先补充资料，再完成提交' : '请核对各单处理结果'}</p>
        <UiButton disabled={busy} onClick={close}>{succeeded === ids.length ? '完成' : '关闭'}</UiButton>
        {items.some(item => !item.plan) && <UiButton disabled={busy || loading} onClick={() => setReadAttempt(value => value + 1)}>重试读取</UiButton>}
        <UiButton variant="primary" disabled={busy || loading || !remaining} onClick={() => void run()}>{busy ? '正在提交…' : !ready && remaining ? '补充并提交' : attempted ? '重试未成功项' : mode === 'resubmit' ? '确认重新提交已作废生产单' : '确认按当前环节提交生产单'}</UiButton>
      </footer>
    </section>
  </div>, document.body)}</ImagePreviewProvider>
}
