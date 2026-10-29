import type { ReactNode } from 'react'
import { useRef } from 'react'
import { LockKeyhole, Plus } from 'lucide-react'
import type { ProductionListRecord } from './productionWorkspaceTypes'
import type { ProductionTableAccess } from './productionTableEditing'
import type { ProductionTableAttachments } from './useProductionTableAttachments'
import { productionTableFieldAction, productionTableReadOnlyReason, productionTableUploadSlot } from './productionTableFieldPolicy'

export function ProductionTableSpecialCell({ field, label, record, access, attachments, disabled, focused, children }: { field: string; label: string; record: ProductionListRecord; access: ProductionTableAccess; attachments: ProductionTableAttachments; disabled: boolean; focused: boolean; children: ReactNode }) {
  const input = useRef<HTMLInputElement>(null)
  const action = productionTableFieldAction(field)
  const upload = productionTableUploadSlot(field, record, access)
  const reason = productionTableReadOnlyReason(field, record)
  if (!action) return <span tabIndex={0} title={reason} aria-label={label + '：' + reason} className="group/readonly flex min-h-9 items-center justify-center gap-1"><span className="min-w-0 flex-1">{children}</span><LockKeyhole size={11} aria-hidden="true" className="shrink-0 text-[#91aaa3] opacity-0 group-hover/readonly:opacity-100 group-focus/readonly:opacity-100" /></span>
  if (!upload) return <div className="min-w-0" title={action === 'workflow' ? '流程字段，请通过操作列办理。' : reason}>{children}</div>
  return <div className="group/special flex min-w-0 items-center gap-1 py-1" data-attachment-toolbar="true">
    <div className="flex size-6 shrink-0 items-center">
      {focused && <button type="button" title={`添加${label}`} aria-label={'上传 ' + label + ' ' + (record.businessId || record.id)} disabled={disabled} onClick={(event) => { event.stopPropagation(); input.current?.click() }} className="grid size-6 shrink-0 place-items-center rounded text-[#7b9690] transition-colors hover:bg-[#e8f5ef] hover:text-[#087f68] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087f68]/30 disabled:opacity-40"><Plus size={15} aria-hidden="true" /></button>}
    </div>
    <input ref={input} type="file" multiple className="hidden" aria-label={`选择${label}`} accept={upload === 'dxfFiles' ? undefined : upload === 'cadImages' ? 'image/*,video/*,application/pdf' : 'image/*'} disabled={disabled} onChange={(event) => { const files = Array.from(event.currentTarget.files ?? []); if (files.length) attachments.stage(record, field, label, upload, files); event.currentTarget.value = '' }} />
    <div className="min-w-0 flex-1">{children}</div>
  </div>
}
