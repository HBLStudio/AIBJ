import { useState } from 'react'
import { AlertTriangle, Eye, GripVertical, PencilLine, RotateCcw, Save } from 'lucide-react'
import { ConfirmDialog } from './ConfirmDialog'
import { ProductionDraftReviewDialog } from './ProductionDraftReviewDialog'
import { ProductionTableHistoryControls } from './ProductionTableHistoryControls'
import { productionDraftChanges } from './productionDraftChanges'
import { useProductionDraftBarPosition } from './useProductionDraftBarPosition'
import { UiButton } from './UiButton'
import type { ProductionTableEditing } from './useProductionTableEditing'

export function ProductionDraftBar({ editing }: { editing: ProductionTableEditing }) {
  const [panel, setPanel] = useState<'review' | 'discard' | null>(null)
  const changes = productionDraftChanges(editing)
  const orderCount = new Set(changes.map((change) => change.orderId)).size
  const fieldCount = changes.length
  const busy = editing.batchSaving || editing.saving > 0
  const failed = editing.failures.length > 0 || changes.some((change) => change.error)
  const editingCell = editing.active ? editing.drafts[editing.active] : null
  const visible = Boolean(fieldCount || busy || editingCell || editing.canRedo)
  const floating = useProductionDraftBarPosition(visible)
  if (!visible) return editing.saved ? <p role="status" className="mt-2 text-xs text-brand">业务数据已保存</p> : null
  const status = busy ? '正在保存' : failed ? '保存失败' : editingCell ? '正在编辑' : fieldCount ? '待保存' : '已撤销'
  return <>
    <section ref={floating.element} aria-label="业务数据保存" style={floating.style} {...floating.surface} className={`fixed z-40 flex w-[min(980px,calc(100vw-24px))] touch-none select-none items-stretch gap-2 rounded-2xl border border-[#c2dfd5] bg-surface p-3 shadow-[0_12px_40px_-8px_#173e3438,0_2px_8px_#173e3410] ${floating.dragging ? 'cursor-grabbing' : 'cursor-grab'} [&_button]:cursor-pointer [&_button:disabled]:cursor-not-allowed`}>
      <button type="button" data-draft-bar-handle aria-label="移动保存工具条" title="拖动空白处可移动；方向键移动，Home 恢复表格上部" {...floating.handle} className={`flex w-6 shrink-0 touch-none select-none items-center justify-center rounded-lg text-[#8ba59c] hover:bg-brand-surface hover:text-brand focus-visible:outline-2 focus-visible:outline-brand ${floating.dragging ? 'cursor-grabbing bg-brand-surface' : 'cursor-grab'}`}><GripVertical size={19} aria-hidden="true" /></button>
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-5 gap-y-3">
        <div className="min-w-0"><p role="status" aria-live="polite" className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink"><span className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs ${failed ? 'bg-danger-surface text-danger' : 'bg-brand-surface text-brand'}`}>{failed ? <AlertTriangle size={13} aria-hidden="true" /> : <PencilLine size={13} aria-hidden="true" />}{status}</span><span>已修改 {orderCount} 张生产单、{fieldCount} 个字段</span></p><p className="mt-1.5 text-[11px] leading-5 text-muted">{fieldCount ? '修改后需保存，才能办理生产单或切换视图。' : '修改已撤销，可点击重做恢复。'}</p></div>
        <div className="flex flex-wrap items-center gap-2"><div data-production-onboarding="history" className="mr-1 border-r border-border pr-3"><ProductionTableHistoryControls editing={editing} /></div><UiButton size="sm" icon={Eye} disabled={busy || !fieldCount} onClick={() => setPanel('review')}>查看修改</UiButton><UiButton size="sm" icon={RotateCcw} disabled={busy || !fieldCount} onClick={() => setPanel('discard')}>放弃修改</UiButton><div data-production-onboarding="save"><UiButton size="sm" variant="primary" icon={Save} disabled={busy || !fieldCount} onClick={() => { void editing.saveAll() }}>{busy ? '保存中…' : '保存修改'}</UiButton></div></div>
      </div>
    </section>
    {panel === 'review' && <ProductionDraftReviewDialog changes={changes} busy={busy} error={failed ? '部分修改尚未保存成功，已保留失败项，请检查后重试。' : undefined} onClose={() => setPanel(null)} onSave={() => { void editing.saveAll().then((success) => { if (success) setPanel(null) }) }} />}
    {panel === 'discard' && <ConfirmDialog title="放弃业务数据修改" message="将放弃全部尚未保存的字段和附件修改；此前已保存成功的数据不会撤销。" cancelLabel="返回编辑" confirmLabel="放弃修改" busy={busy} variant="danger" onCancel={() => setPanel(null)} onConfirm={() => { editing.discardAll(); setPanel(null) }} />}
  </>
}
