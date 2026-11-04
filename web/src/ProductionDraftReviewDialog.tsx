import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertCircle, ArrowRight, ClipboardList, FileText, ImageOff, LoaderCircle, Save, X } from 'lucide-react'
import { UiButton } from './UiButton'
import { useNewQuoteDialogFocus } from './useNewQuoteDialogFocus'
import type { ProductionDraftChange } from './productionDraftChanges'
import { isProductionImageAttachment } from '../../shared/production-media'
import { ImageViewer } from './ImageViewer'

type ReviewAttachment = NonNullable<ProductionDraftChange['beforeAttachments']>[number] & { file?: File; removed?: boolean }

function AttachmentPreview({ attachment }: { attachment: ReviewAttachment }) {
  const [url, setUrl] = useState(attachment.url ?? '')
  const [previewOpen, setPreviewOpen] = useState(false)
  useEffect(() => {
    if (!attachment.file) { setUrl(attachment.url ?? ''); return }
    const objectUrl = URL.createObjectURL(attachment.file)
    setUrl(objectUrl)
    return () => URL.revokeObjectURL(objectUrl)
  }, [attachment.file, attachment.url])
  const image = isProductionImageAttachment(attachment)
  return <div className={`flex min-w-0 items-center gap-2 rounded-md border border-border bg-white p-1.5 ${attachment.removed ? 'opacity-60' : ''}`}>
    {image && url ? <button type="button" aria-label={'放大查看 ' + attachment.name} onClick={() => setPreviewOpen(true)} className="relative size-14 shrink-0 overflow-hidden rounded bg-surface-muted focus-visible:outline-2 focus-visible:outline-brand">
      <img src={url} alt={attachment.name} className="size-full object-contain" />
      {attachment.removed && <span className="absolute inset-x-0 bottom-0 bg-danger/90 px-0.5 text-[9px] leading-4 text-white">已移除</span>}
    </button> : <span className="grid size-14 shrink-0 place-items-center rounded bg-surface-muted text-muted">{image ? <ImageOff size={18} aria-hidden="true" /> : <FileText size={18} aria-hidden="true" />}</span>}
    <span className="min-w-0 break-all text-xs text-muted">{attachment.name}{attachment.removed ? '（已移除）' : ''}</span>
    {previewOpen && url && <ImageViewer images={[{ url, name: attachment.name }]} index={0} onClose={() => setPreviewOpen(false)} zIndex={140} />}
  </div>
}

function AttachmentValue({ items, text }: { items?: ReviewAttachment[]; text: string }) {
  if (!items?.length) return <p className="whitespace-pre-wrap break-words text-xs leading-6 [overflow-wrap:anywhere]">{text || '（无附件）'}</p>
  return <div className="space-y-2">{items.map((attachment, index) => <AttachmentPreview key={`${attachment.name}:${index}`} attachment={attachment} />)}{text && <p className="whitespace-pre-wrap break-words text-xs leading-5 [overflow-wrap:anywhere]">{text}</p>}</div>
}

export function ProductionDraftReviewDialog({ changes, busy, error, onClose, onSave }: {
  changes: ProductionDraftChange[]
  busy: boolean
  error?: string
  onClose: () => void
  onSave: () => void
}) {
  const dialog = useRef<HTMLElement>(null)
  const title = useId()
  const description = useId()
  useNewQuoteDialogFocus(dialog, busy, onClose)
  useEffect(() => {
    const roots = [document.documentElement, document.body]
    const previous = roots.map((root) => root.style.overflow)
    roots.forEach((root) => { root.style.overflow = 'hidden' })
    return () => { roots.forEach((root, index) => { root.style.overflow = previous[index] }) }
  }, [])
  const groups = new Map<string, { label: string; changes: ProductionDraftChange[] }>()
  for (const change of changes) {
    const group = groups.get(change.orderId) ?? { label: change.orderLabel, changes: [] }
    group.changes.push(change)
    groups.set(change.orderId, group)
  }
  return createPortal(<div className="ui-overlay fixed inset-0 z-[120] grid place-items-center p-4" onPointerDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); if (event.target === event.currentTarget && !busy) onClose() }}>
    <section ref={dialog} role="dialog" aria-modal="true" aria-labelledby={title} aria-describedby={description} className="ui-dialog flex max-h-[min(86dvh,800px)] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-2xl" onClick={(event) => event.stopPropagation()}>
      <header className="flex shrink-0 items-start gap-3 border-b border-border px-5 py-5 sm:px-6">
        <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-surface text-brand"><ClipboardList size={22} aria-hidden="true" /></span>
        <div className="min-w-0 flex-1"><h2 id={title} className="text-lg font-semibold text-ink">查看业务数据修改</h2><p className="mt-1 text-xs text-muted">保存前核对本次变更</p></div>
        <button type="button" aria-label="关闭弹窗" title="关闭" disabled={busy} onClick={onClose} className="grid size-8 shrink-0 place-items-center rounded-lg text-muted hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-40"><X size={18} /></button>
      </header>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain bg-[#f6f8f9] px-4 py-5 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-2"><p id={description} className="text-xs leading-5 text-muted">这些修改尚未保存到业务数据，保存个人视图不会保存它们。</p><span className="shrink-0 rounded-full border border-[#cde6df] bg-brand-surface px-2.5 py-1 text-xs font-medium text-brand">{groups.size} 张生产单 · {changes.length} 个字段</span></div>
        {[...groups].map(([id, group]) => <article key={id} data-draft-review-order={id} className="overflow-hidden rounded-xl border border-border bg-surface shadow-sm">
          <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3"><h3 className="flex min-w-0 items-center gap-2 text-sm font-semibold text-ink"><FileText size={15} className="shrink-0 text-brand" aria-hidden="true" /><span className="break-all">{group.label}</span></h3><span className="shrink-0 text-xs text-muted">{group.changes.length} 项修改</span></header>
          <table aria-label="字段修改对比" className="w-full table-fixed border-collapse text-left text-sm">
            <colgroup><col className="w-[22%] sm:w-[20%]" /><col className="w-[39%] sm:w-[40%]" /><col className="w-[39%] sm:w-[40%]" /></colgroup>
            <thead className="bg-surface-muted text-[11px] text-muted"><tr><th scope="col" className="px-3 py-2.5 font-medium sm:px-4">字段</th><th scope="col" className="px-3 py-2.5 font-medium sm:px-4">修改前</th><th scope="col" className="bg-[#eef8f4] px-3 py-2.5 font-medium text-brand sm:px-4"><span className="flex items-center gap-1.5"><ArrowRight size={12} aria-hidden="true" />修改后</span></th></tr></thead>
            <tbody className="divide-y divide-border">{group.changes.map((change) => <tr key={change.key} className="align-top"><th scope="row" className="break-words px-3 py-4 font-medium text-ink sm:px-4">{change.label}{change.attachment && <span className="mt-1 block text-[10px] font-normal text-muted">附件变更</span>}</th><td className="px-3 py-4 text-xs leading-6 text-muted sm:px-4 sm:text-sm">{change.attachment ? <AttachmentValue items={change.beforeAttachments} text={change.before} /> : <span className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{change.before}</span>}</td><td className="bg-[#f4fbf7] px-3 py-4 sm:px-4">{change.attachment ? <AttachmentValue items={change.afterAttachments} text={change.after} /> : <p className="whitespace-pre-wrap break-words text-xs font-medium leading-6 text-[#176247] [overflow-wrap:anywhere] sm:text-sm">{change.after}</p>}{change.error && <p className="mt-2 text-xs leading-5 text-danger">{change.error}</p>}</td></tr>)}</tbody>
          </table>
        </article>)}
        {error && <p role="alert" className="flex items-start gap-2 rounded-lg border border-danger-border bg-danger-surface px-3 py-3 text-xs leading-5 text-danger"><AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />{error}</p>}
      </div>
      <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-border bg-surface px-5 py-4 sm:px-6"><span className="text-xs text-muted">仅保存资料，不会提交或推进流程</span><div className="flex items-center gap-2"><UiButton disabled={busy} onClick={onClose}>返回编辑</UiButton><UiButton variant="primary" icon={busy ? LoaderCircle : Save} disabled={busy || !changes.length} onClick={onSave}>{busy ? '保存中…' : '保存修改'}</UiButton></div></footer>
    </section>
  </div>, document.body)
}
