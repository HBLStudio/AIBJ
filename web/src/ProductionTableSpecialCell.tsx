import type { ReactNode } from 'react'
import { useRef } from 'react'
import { Plus, RotateCcw, Trash2 } from 'lucide-react'
import { productionAttachmentFiles } from './productionAttachmentClear'
import type { ProductionListRecord } from './productionWorkspaceTypes'
import type { ProductionTableAccess } from './productionTableEditing'
import type { ProductionTableAttachments } from './useProductionTableAttachments'
import { productionTableFieldAction, productionTableReadOnlyReason, productionTableUploadSlot } from './productionTableFieldPolicy'

export function ProductionTableSpecialCell({ field, label, record, access, attachments, disabled, focused, children }: { field: string; label: string; record: ProductionListRecord; access: ProductionTableAccess; attachments: ProductionTableAttachments; disabled: boolean; focused: boolean; children: ReactNode }) {
  const input = useRef<HTMLInputElement>(null)
  const action = productionTableFieldAction(field)
  const upload = productionTableUploadSlot(field, record, access)
  const reason = productionTableReadOnlyReason(field, record)
  if (!action) return <span title={reason} className="flex min-h-9 items-center justify-center"><span className="min-w-0 flex-1">{children}</span></span>
  if (!upload) return <div className={action === 'attachment' ? 'production-attachment-content' : 'min-w-0'} title={action === 'workflow' ? '流程字段，请通过操作列办理。' : reason}>{children}</div>
  return <div className="production-attachment-content group/special" data-attachment-toolbar="true">
    {focused && attachments.editingKey === record.id + ':' + field && <span className="text-center text-[11px] text-brand" data-production-image-editing>图片编辑中 · 粘贴追加</span>}
    <div className="production-attachment-add">
      {focused && <button type="button" title={`添加${label}`} aria-label={'上传 ' + label + ' ' + (record.businessId || record.id)} disabled={disabled} onClick={(event) => { event.stopPropagation(); input.current?.click() }} className="grid size-6 shrink-0 place-items-center rounded text-[#7b9690] transition-colors hover:bg-[#e8f5ef] hover:text-[#087f68] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087f68]/30 disabled:opacity-40"><Plus size={15} aria-hidden="true" /></button>}
    </div>
    <input ref={input} type="file" multiple className="hidden" aria-label={`选择${label}`} accept={upload === 'dxfFiles' ? undefined : upload === 'cadImages' ? 'image/*,video/*,application/pdf' : 'image/*'} disabled={disabled} onChange={(event) => { const files = Array.from(event.currentTarget.files ?? []); if (files.length) attachments.stage(record, field, label, upload, files); event.currentTarget.value = '' }} />
    {children}
    {focused && (productionAttachmentFiles(record, field).length > 0 || Boolean(field === 'image' && record.image) || Boolean(attachments.drafts[record.id + ':' + field]?.files.length) || Boolean(attachments.drafts[record.id + ':' + field]?.clearUndo)) && <button type="button" aria-label={(attachments.drafts[record.id + ':' + field]?.clearUndo ? '撤销清空 ' : '清空附件 ') + label + ' ' + (record.businessId || record.id)} title={attachments.drafts[record.id + ':' + field]?.clearUndo ? '恢复清空前的附件草稿' : '清空此格全部附件，点击页面保存后生效'} disabled={disabled} onClick={(event) => { event.stopPropagation(); attachments.toggleClear(record, field, label, upload) }} className="production-attachment-clear grid size-6 shrink-0 place-items-center rounded text-[#91aaa3] hover:bg-[#fff2ef] hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/30 disabled:opacity-40">{attachments.drafts[record.id + ':' + field]?.clearUndo ? <RotateCcw size={13} /> : <Trash2 size={13} />}</button>}
  </div>
}
