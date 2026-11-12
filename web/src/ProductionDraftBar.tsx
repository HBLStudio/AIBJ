import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, MoreHorizontal, RotateCcw, Save } from 'lucide-react'
import { ConfirmDialog } from './ConfirmDialog'
import { ProductionDraftReviewDialog } from './ProductionDraftReviewDialog'
import { ProductionTableHistoryControls } from './ProductionTableHistoryControls'
import { productionDraftChanges } from './productionDraftChanges'
import { UiButton, uiButtonClass } from './UiButton'
import type { ProductionTableEditing } from './useProductionTableEditing'

export function ProductionDraftBar({ editing }: { editing: ProductionTableEditing }) {
  const [panel, setPanel] = useState<'review' | 'discard' | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const root = useRef<HTMLElement>(null)
  const more = useRef<HTMLButtonElement>(null)
  const changes = productionDraftChanges(editing)
  const orderCount = new Set(changes.map((change) => change.orderId)).size
  const fieldCount = changes.length
  const busy = editing.batchSaving || editing.saving > 0
  const failed = editing.failures.length > 0 || changes.some((change) => change.error)
  const editingCell = editing.active ? editing.drafts[editing.active] : null
  const visible = Boolean(fieldCount || busy || editing.canRedo)
  useEffect(() => {
    if (!menuOpen) return
    const close = (event: PointerEvent) => { if (event.target instanceof Node && !root.current?.contains(event.target)) setMenuOpen(false) }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [menuOpen])
  if (!visible) return editing.saved ? <span role="status" className="production-draft-saved text-sm text-brand">业务数据已保存</span> : null
  const status = busy ? '正在保存' : failed ? '保存失败' : editingCell ? '正在编辑' : fieldCount ? '待保存' : '已撤销'
  return <>
    <section ref={root} aria-label="业务数据保存" className="production-draft-inline relative flex shrink-0 items-center gap-1.5" onKeyDown={(event) => {
      if (event.key === 'Escape' && menuOpen) { event.stopPropagation(); setMenuOpen(false); more.current?.focus() }
    }}>
      <button type="button" aria-label="查看修改" disabled={busy || !fieldCount} title={`${status}：已修改 ${orderCount} 张生产单、${fieldCount} 个字段，点击查看修改`} onClick={() => setPanel('review')} className={`h-9 whitespace-nowrap rounded-md px-2 text-sm font-medium hover:underline disabled:no-underline ${failed ? 'text-danger' : 'text-brand'}`}>
        <span role="status" aria-live="polite"><span className="sr-only">{status}，已修改 {orderCount} 张生产单、{fieldCount} 个字段</span><span aria-hidden="true" className="inline-flex items-center gap-1">{failed && <AlertTriangle size={14} />}{failed ? '保存失败' : busy ? '保存中…' : fieldCount ? `${orderCount} 单 · ${fieldCount} 项` : '已撤销'}</span></span>
      </button>
      <div data-production-onboarding="history"><ProductionTableHistoryControls editing={editing} compact /></div>
      <div data-production-onboarding="save"><UiButton variant="primary" icon={Save} disabled={busy || !fieldCount} onClick={() => { setMenuOpen(false); void editing.saveAll() }}>{busy ? '保存中…' : '保存修改'}</UiButton></div>
      <button ref={more} type="button" aria-label="更多编辑操作" title="更多编辑操作" aria-expanded={menuOpen} onClick={() => setMenuOpen(value => !value)} className={uiButtonClass('secondary', 'w-9 px-0')}><MoreHorizontal size={16} aria-hidden="true" /></button>
      {menuOpen && <div className="absolute right-0 top-full z-40 mt-1 w-48 rounded-lg border border-border bg-surface p-1 shadow-lg">
        <UiButton className="w-full justify-start border-0 text-sm" disabled={busy || !fieldCount} onClick={() => { setMenuOpen(false); setPanel('review') }}>查看修改</UiButton>
        <UiButton variant="danger" icon={RotateCcw} className="w-full justify-start border-0 text-sm" disabled={busy || !fieldCount} onClick={() => { setMenuOpen(false); setPanel('discard') }}>放弃修改</UiButton>
      </div>}
    </section>
    {panel === 'review' && <ProductionDraftReviewDialog changes={changes} busy={busy} error={failed ? '部分修改尚未保存成功，已保留失败项，请检查后重试。' : undefined} onClose={() => { setPanel(null); requestAnimationFrame(() => root.current?.querySelector<HTMLButtonElement>('[aria-label="查看修改"]')?.focus()) }} onSave={() => { void editing.saveAll().then((success) => { if (success) setPanel(null) }) }} />}
    {panel === 'discard' && <ConfirmDialog title="放弃业务数据修改" message="将放弃全部尚未保存的字段和附件修改；此前已保存成功的数据不会撤销。" cancelLabel="返回编辑" confirmLabel="放弃修改" busy={busy} variant="danger" onCancel={() => { setPanel(null); requestAnimationFrame(() => more.current?.focus()) }} onConfirm={() => { editing.discardAll(); setPanel(null) }} />}
  </>
}
