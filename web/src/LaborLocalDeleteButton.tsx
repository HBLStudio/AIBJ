import { useRef, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { canDeleteDesignDevLabor } from '../../shared/labor-local-delete'
import { requestJson } from './apiClient'
import { ConfirmDialog } from './ConfirmDialog'
import { readableApiError } from './errorMessages'
import { laborRecordKey, type LaborListRecord } from './laborTypes'
import { WorkspaceIconAction } from './WorkspaceActionButton'

export function LaborLocalDeleteButton({ record, roleCodes, currentUnionId, onDeleted }: {
  record: LaborListRecord
  roleCodes: string[]
  currentUnionId: string | null
  onDeleted: (id: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const running = useRef(false)
  if (!canDeleteDesignDevLabor(roleCodes, currentUnionId, {
    isDirectDesignDevEntry: record.isDirectDesignDevEntry, laborStatus: record.laborStatus, quoterUnionId: record.quoter?.unionId,
  })) return null
  const remove = async () => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError(null)
    try {
      const result = await requestJson<{ deleted: boolean }>(`/api/labor-fee-confirmations/${encodeURIComponent(laborRecordKey(record))}`, { method: 'DELETE' })
      if (!result.deleted) throw new Error('删除结果未确认，请刷新列表核对。')
      setOpen(false)
      onDeleted(record.id)
    } catch (reason) {
      setError(readableApiError(reason, '删除未完成，请保留当前页面并重试；结果不明时先刷新列表核对。'))
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return <>
    <WorkspaceIconAction menuLabel="删除工费单" danger aria-label={`删除工费单 ${record.sku || record.businessId || '未命名'}`} title="删除工费单"
      onClick={(event) => { event.stopPropagation(); setError(null); setOpen(true) }}
      onDoubleClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}
      className="grid size-8 place-items-center rounded-md text-[#a94a36] hover:bg-[#fff0ec] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#a94a36]">
      <Trash2 size={16} />
    </WorkspaceIconAction>
    {open && <ConfirmDialog title="删除工费单" message={`确认删除「${record.sku || record.businessId || '当前工费单'}」？删除后将从工费审核列表移除，关联的未下发合同资料一并停用，历史操作记录保留。`}
      confirmLabel="确认删除" variant="danger" busy={busy} error={error} onCancel={() => { if (!running.current) setOpen(false) }} onConfirm={() => { void remove() }} />}
  </>
}
