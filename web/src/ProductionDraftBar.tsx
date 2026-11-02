import { useState } from 'react'
import { AlertTriangle, PencilLine, Save } from 'lucide-react'
import { ConfirmDialog } from './ConfirmDialog'
import { UiButton } from './UiButton'
import type { ProductionTableEditing } from './useProductionTableEditing'

export function ProductionDraftBar({ editing }: { editing: ProductionTableEditing }) {
  const [panel, setPanel] = useState<'review' | 'discard' | null>(null)
  const textDrafts = Object.values(editing.drafts).filter((draft) => draft.status !== 'saved' && (draft.status === 'error' || draft.value.trim() !== draft.original.trim()))
  const fileDrafts = Object.values(editing.attachments.drafts).filter((draft) => draft.files.length || draft.removals.length)
  const orderCount = new Set([...textDrafts, ...fileDrafts].map((draft) => draft.record.id)).size
  const fieldCount = textDrafts.length + fileDrafts.length
  const busy = editing.batchSaving || editing.saving > 0
  const failed = editing.failures.length > 0 || fileDrafts.some((draft) => draft.error)
  const editingCell = editing.active ? editing.drafts[editing.active] : null
  if (!fieldCount && !busy && !editingCell) return editing.saved ? <p role="status" className="mt-2 text-xs text-brand">业务数据已保存</p> : null
  const status = busy ? '正在保存' : failed ? '保存失败' : editingCell ? '正在编辑' : '待保存'
  const details = [
    ...textDrafts.map((draft) => `${draft.record.businessId || draft.record.id} · ${draft.label}：${draft.editor.optionLabels?.[draft.original] ?? (draft.original || '（空）')} → ${draft.editor.optionLabels?.[draft.value] ?? (draft.value || '（空）')}`),
    ...fileDrafts.map((draft) => `${draft.record.businessId || draft.record.id} · ${draft.label}：${draft.files.length ? '添加 ' + draft.files.map((file) => file.name).join('、') : ''}${draft.removals.length ? '；移除 ' + draft.removals.map((file) => file.name).join('、') : ''}${draft.slot === 'cadImages' && draft.files.length ? '（替换原 CAD 文件）' : ''}`),
  ]
  return <>
    <section aria-label="业务数据保存" className="fixed inset-x-3 bottom-3 z-40 mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 rounded-panel border border-border-strong bg-surface px-4 py-3 shadow-panel sm:inset-x-5">
      <div className="min-w-0"><p role="status" aria-live="polite" className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink"><span className={failed ? 'text-danger' : 'text-brand'}>{failed ? <AlertTriangle size={16} className="mr-1 inline" /> : <PencilLine size={16} className="mr-1 inline" />}{status}</span><span>已修改 {orderCount} 张生产单、{fieldCount} 个字段</span></p><p className="mt-1 text-xs text-muted">结束编辑仅形成待保存修改。保存业务数据后，才能办理任一生产单或切换视图。</p></div>
      <div className="flex flex-wrap items-center gap-2"><UiButton disabled={busy || !fieldCount} onClick={() => setPanel('review')}>查看修改</UiButton><UiButton disabled={busy || !fieldCount} onClick={() => setPanel('discard')}>放弃修改</UiButton><UiButton variant="primary" icon={Save} disabled={busy || !fieldCount} onClick={() => { void editing.saveAll() }}>{busy ? '保存中…' : '保存修改'}</UiButton></div>
    </section>
    {panel === 'review' && <ConfirmDialog title="查看业务数据修改" message="以下内容尚未保存到业务数据库。保存个人视图只保存布局和筛选，不会保存这些数据。" details={details} detailsLabel="待保存修改（修改前 → 修改后）" cancelLabel="返回编辑" confirmLabel="保存修改" busy={busy} error={failed ? '部分修改尚未保存成功，请返回编辑查看失败原因并修正，或重试保存。' : undefined} onCancel={() => setPanel(null)} onConfirm={() => { void editing.saveAll().then((success) => { if (success) setPanel(null) }) }} />}
    {panel === 'discard' && <ConfirmDialog title="放弃业务数据修改" message="将放弃全部尚未保存的字段和附件修改；此前已保存成功的数据不会撤销。" cancelLabel="返回编辑" confirmLabel="放弃修改" busy={busy} variant="danger" onCancel={() => setPanel(null)} onConfirm={() => { editing.discardAll(); setPanel(null) }} />}
  </>
}
