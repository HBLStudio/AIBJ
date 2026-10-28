import type { ReactNode } from 'react'
import { LockKeyhole, Upload } from 'lucide-react'
import type { ProductionListRecord } from './productionWorkspaceTypes'
import type { ProductionTableAccess } from './productionTableEditing'
import { productionTableFieldAction, productionTableReadOnlyReason, productionTableUploadSlot } from './productionTableFieldPolicy'

export function ProductionTableSpecialCell({ field, label, record, access, onOpen, children }: { field: string; label: string; record: ProductionListRecord; access: ProductionTableAccess; onOpen: () => void; children: ReactNode }) {
  const action = productionTableFieldAction(field)
  const upload = productionTableUploadSlot(field, record, access)
  const reason = productionTableReadOnlyReason(field, record)
  if (!action) return <span tabIndex={0} title={reason} aria-label={label + '：' + reason} className="group/readonly flex min-h-9 items-center justify-center gap-1"><span className="min-w-0 flex-1">{children}</span><LockKeyhole size={11} aria-hidden="true" className="shrink-0 text-[#91aaa3] opacity-0 group-hover/readonly:opacity-100 group-focus/readonly:opacity-100" /></span>
  if (!upload) return <div className="min-w-0" title={action === 'workflow' ? '流程字段，请通过操作列进入详情处理。' : reason}>{children}</div>
  return <div className="group/special min-w-0"><div className="min-w-0">{children}</div><button type="button" title="点击上传，沿用当前资料保存权限" aria-label={'上传 ' + label + ' ' + (record.businessId || record.id)} onClick={(event) => { event.stopPropagation(); onOpen() }} className="mx-auto mt-0.5 inline-flex whitespace-nowrap items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] text-[#087f68] hover:bg-[#e8f5ef] focus-visible:outline focus-visible:outline-[#087f68]"><span>上传</span><Upload size={11} /></button></div>
}
