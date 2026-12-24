import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Ban, X } from 'lucide-react'
import { requestJson } from './apiClient'
import { readableProductionOrderError } from './productionOrderErrors'
import { assertProductionBatchVoidLatest, productionBatchVoidInput, productionBatchVoidPlan, type ProductionBatchVoidItem as Item } from './productionBatchVoid'
import type { ProductionDetail } from './productionWorkspaceTypes'
import { UiButton } from './UiButton'
import { productionStatusDisplayLabel } from '../../shared/production-order-workflow'

export default function ProductionBatchVoidDialog({ ids, onClose, onSaved }: { ids: string[]; onClose: () => void; onSaved: (archivedIds: string[]) => Promise<unknown> }) {
  const title = useId()
  const dialog = useRef<HTMLElement>(null)
  const lock = useRef(false)
  const [items, setItems] = useState<Item[]>(() => ids.map(id => ({ id, state: 'pending' })))
  const itemsRef = useRef(items)
  itemsRef.current = items
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [readAttempt, setReadAttempt] = useState(0)
  const [reason, setReason] = useState('')
  const [attempted, setAttempted] = useState(false)
  const [refreshError, setRefreshError] = useState('')
  useEffect(() => {
    let active = true
    setLoading(true)
    const update = (id: string, patch: Partial<Item>) => { if (active) setItems(current => current.map(item => item.id === id ? { ...item, ...patch } : item)) }
    void (async () => {
      for (const id of ids) {
        if (!active) return
        if (itemsRef.current.some(item => item.id === id && item.state === 'success')) continue
        try {
          const detail = await requestJson<ProductionDetail>('/api/production-workspace/' + encodeURIComponent(id))
          update(id, { businessId: detail.businessId, sku: detail.sku, plan: undefined, error: undefined, state: 'pending' })
          update(id, { plan: productionBatchVoidPlan(detail) })
        } catch (cause) {
          update(id, { plan: undefined, error: readableProductionOrderError(cause, '读取失败，请重试。') })
        }
      }
      if (active) setLoading(false)
    })()
    return () => { active = false }
  }, [ids, readAttempt])
  useEffect(() => { dialog.current?.focus() }, [])
  const close = () => { if (!lock.current) onClose() }
  const trap = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') { event.stopPropagation(); close() }
    if (event.key !== 'Tab') return
    const controls = [...dialog.current!.querySelectorAll<HTMLElement>('button:not([disabled]), textarea:not([disabled])')].filter(node => node.getClientRects().length)
    if (!controls.length) { event.preventDefault(); return }
    if (event.shiftKey && (document.activeElement === controls[0] || document.activeElement === dialog.current)) { event.preventDefault(); controls.at(-1)?.focus() }
    else if (!event.shiftKey && document.activeElement === controls.at(-1)) { event.preventDefault(); controls[0]?.focus() }
  }
  const pending = items.filter(item => item.plan && item.state !== 'success')
  const needsReason = pending.some(item => item.plan?.mode === 'request' || item.plan?.mode === 'design')
  const succeeded = items.filter(item => item.state === 'success').length
  const counts = (mode: string) => pending.filter(item => item.plan?.mode === mode).length
  const update = (id: string, patch: Partial<Item>) => setItems(current => current.map(item => item.id === id ? { ...item, ...patch } : item))
  const run = async () => {
    if (lock.current || loading || !pending.length || (needsReason && !reason.trim())) return
    lock.current = true; setBusy(true); setAttempted(true); setRefreshError('')
    let successful = false
    const archivedIds: string[] = []
    try {
      for (const item of pending) {
        try {
          const input = productionBatchVoidInput(item.plan!, reason)
          const url = '/api/production-workspace/' + encodeURIComponent(item.id)
          const latest = await requestJson<ProductionDetail>(url)
          assertProductionBatchVoidLatest(item.plan!, latest)
          await requestJson(url + '/actions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) })
          successful = true
          if (item.plan?.mode !== 'request') archivedIds.push(item.id)
          update(item.id, { state: 'success', error: undefined })
        } catch (cause) {
          update(item.id, { state: 'failed', error: readableProductionOrderError(cause, '未确认办理成功，请核对操作历史后重试。') })
        }
      }
    } finally {
      if (successful) {
        try { await onSaved(archivedIds) } catch { setRefreshError('办理结果已保留，列表刷新失败。请关闭后刷新列表，不要重复办理成功项。') }
      }
      lock.current = false; setBusy(false)
    }
  }
  return createPortal(<div className="ui-overlay fixed inset-0 z-[100] grid place-items-center p-3 sm:p-5" onClick={event => { event.stopPropagation(); if (event.target === event.currentTarget) close() }}>
    <section ref={dialog} role="dialog" aria-modal="true" aria-labelledby={title} tabIndex={-1} onKeyDown={trap} className="flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-panel outline-none">
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border p-4 sm:px-5"><div className="flex items-center gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-full bg-danger-surface text-danger"><Ban size={20} /></span><div><h2 id={title} className="text-base font-semibold text-ink">批量作废生产单</h2><p className="mt-1 text-sm text-muted">已勾选 {ids.length} 条 · 包含其他页的勾选</p></div></div><UiButton aria-label="关闭批量作废" disabled={busy} onClick={close}><X size={16} /></UiButton></header>
      <div className="min-h-0 space-y-4 overflow-y-auto p-4 text-sm leading-6 sm:p-5">
        <div className="space-y-1 rounded-control border border-danger/30 bg-danger-surface p-3 text-ink"><p>作废完成的原单转入「已作废」视图。申请作废须由本单跟单员确认。</p>{items.some(item => item.plan?.mode === 'design') && <p>设计开发生产单填写原因后立即作废，无需跟单再次确认。</p>}<p>已产生的工费和合同记录保留。不能办理的记录将跳过。</p></div>
        <p aria-label="批量作废统计">直接作废 {counts('direct')} 条 · 申请作废 {counts('request')} 条 · 确认作废 {counts('confirm')} 条{counts('design') > 0 ? ` · 设计开发作废 ${counts('design')} 条` : ''}</p>
        {loading && <p role="status" className="text-muted">正在逐单核对资料…</p>}
        {attempted && <p role="status" className="text-brand">已成功 {succeeded} 条，未成功 {ids.length - succeeded} 条。成功项不会再次办理。</p>}
        <div className="space-y-2">{items.map(item => <article key={item.id} className="space-y-1 rounded-control border border-border p-3 [overflow-wrap:anywhere]">
          <p className="font-semibold text-ink">{item.businessId || item.id} · {item.sku || 'SKU未填写'}</p>
          {item.plan && <p className="text-muted">{productionStatusDisplayLabel(item.plan.detail.status, item.plan.detail.orderType)} · {item.plan.task.label}{item.plan.mode === 'request' ? '，等待跟单确认' : '，完成后转入「已作废」'}</p>}
          {item.state === 'success' && <p className="text-brand">{item.plan?.mode === 'request' ? '申请已提交，等待跟单确认' : '已作废'}</p>}
          {item.error && <p role="alert" className="text-danger">{item.error}</p>}
        </article>)}</div>
        {needsReason && <label className="block space-y-2 font-medium text-ink">统一作废原因 <span className="text-danger">*</span><textarea aria-label="统一作废原因" maxLength={4000} disabled={busy || loading} value={reason} onChange={event => setReason(event.target.value)} placeholder="填写本批次需要作废的原因" className="block min-h-24 w-full rounded-control border border-border p-3 font-normal" /><span className="block font-normal text-muted">此原因用于所有申请作废及设计开发作废项，直接作废和跟单确认无需填写。</span></label>}
        {refreshError && <p role="alert" className="text-danger">{refreshError}</p>}
      </div>
      <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-border p-4 sm:px-5">
        <UiButton disabled={busy} onClick={close}>{succeeded === ids.length ? '完成' : '取消'}</UiButton>
        {items.some(item => item.state !== 'success' && item.error) && <UiButton disabled={busy || loading} onClick={() => setReadAttempt(value => value + 1)}>重新核对未成功项</UiButton>}
        <UiButton variant="danger" disabled={busy || loading || !pending.length || (needsReason && !reason.trim())} onClick={() => void run()}>{busy ? '正在办理…' : attempted ? '重试未成功项' : '确认批量作废'}</UiButton>
      </footer>
    </section>
  </div>, document.body)
}
