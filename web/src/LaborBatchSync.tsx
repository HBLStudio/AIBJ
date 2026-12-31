import { useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeftRight } from 'lucide-react'
import { WorkspaceActionButton as UiButton } from './WorkspaceActionButton'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { QuoteBatchSyncConfirmDialog, type BatchSyncResult, type BatchSyncTarget } from './QuoteBatchSyncConfirmDialog'
import { laborSyncCandidatesModalProps, QuoteSyncCandidatesModal } from './QuoteSyncCandidatesModal'

type LaborBatchSyncPreview = {
  candidateRecordId?: string
  material?: string
  style?: string
  targets?: BatchSyncTarget[]
}

export function LaborBatchSync({
  enabled,
  selectedIds,
  onError,
  onSynced,
}: {
  enabled: boolean
  selectedIds: Set<string>
  onError: (message: string | null) => void
  onSynced: (syncedIds: string[]) => void
}) {
  const [previewing, setPreviewing] = useState(false)
  const [preview, setPreview] = useState<{ candidateRecordId: string; material: string; style: string; targets: BatchSyncTarget[] } | null>(null)
  const [candidatesOpen, setCandidatesOpen] = useState(false)
  const [sourceRecordId, setSourceRecordId] = useState<string | null>(null)

  if (!enabled) return null

  const open = async () => {
    if (!selectedIds.size || previewing) return
    onError(null)
    setPreviewing(true)
    try {
      const body = await requestJson<LaborBatchSyncPreview>('/api/labor-fee-confirmations/batch-sync/preview', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ recordIds: [...selectedIds] }),
      })
      const targets = body.targets ?? []
      if (!body.candidateRecordId || !body.material || !body.style || !targets.length) {
        throw new Error('批量同步预检结果无效，请刷新后重试。')
      }
      setSourceRecordId(null)
      setPreview({ candidateRecordId: body.candidateRecordId, material: body.material, style: body.style, targets })
      setCandidatesOpen(true)
    } catch (cause) {
      onError(readableApiError(cause, '批量同步工费检查失败，请确认所选工费均为报价处理或退回报价，且材质和款式相同。'))
    } finally {
      setPreviewing(false)
    }
  }

  const close = () => {
    setCandidatesOpen(false)
    setPreview(null)
    setSourceRecordId(null)
  }

  const submit = async (targets: BatchSyncTarget[], source: string): Promise<BatchSyncResult> => {
    const syncedIds: string[] = []
    const failures: BatchSyncResult['failures'] = []
    for (const target of targets) {
      try {
        await requestJson(`/api/labor-fee-confirmations/${encodeURIComponent(target.recordId)}/sync-apply`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sourceRecordId: source }),
        })
        syncedIds.push(target.recordId)
      } catch (cause) {
        failures.push({ recordId: target.recordId, message: readableApiError(cause, '同步失败，请稍后重试。') })
      }
    }
    if (syncedIds.length) onSynced(syncedIds)
    return { syncedIds, failures }
  }

  return <>
    <UiButton disabled={!selectedIds.size || previewing} title={selectedIds.size ? '选择来源工费单并同步明细到所选工费' : '请先选择工费记录'} icon={ArrowLeftRight} onClick={() => void open()}>{previewing ? '正在检查...' : '从其他工费单同步明细'}</UiButton>
    {candidatesOpen && preview && <QuoteSyncCandidatesModal
      quoteId={preview.candidateRecordId}
      candidatesPath={`/api/labor-fee-confirmations/${encodeURIComponent(preview.candidateRecordId)}/sync-candidates`}
      {...laborSyncCandidatesModalProps}
      title="选择批量同步来源"
      description="仅显示相同材质和款式的工费审核记录。可按系统 ID、多维表格记录 ID、SKU 搜索。将复制来源倒模重量（如有）、全部报价明细（含倒模费），追加报价员备注和有权查看的私密备注，并立即保存到所选工费。"
      onSelect={async (id) => { setSourceRecordId(id) }}
      onClose={() => setCandidatesOpen(false)}
    />}
    {preview && sourceRecordId && !candidatesOpen && createPortal(<QuoteBatchSyncConfirmDialog
      sourceRecordId={sourceRecordId}
      targets={preview.targets}
      title="确认批量同步工费"
      completeTitle="批量同步结果"
      targetHeading="目标工费"
      description={`将来源倒模重量（如有）和全部报价明细（含倒模费）同步到以下 ${preview.targets.length} 条工费，并追加报价员备注和有权查看的私密备注，保留原有备注。客户、规格、银价金价不会覆盖。`}
      onClose={close}
      onSubmit={submit}
    />, document.body)}
  </>
}
