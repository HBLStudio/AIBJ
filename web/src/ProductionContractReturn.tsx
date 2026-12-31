import { useState } from 'react'
import { Undo2 } from 'lucide-react'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { ConfirmDialog } from './ConfirmDialog'
import { WorkspaceActionButton } from './WorkspaceActionButton'
import { productionReturnLabels } from './productionRowAction'
import type { ProductionListRecord } from './productionWorkspaceTypes'

type CurrentProduction = Pick<ProductionListRecord, 'businessId' | 'sku'>

export function ProductionContractReturn({ selectedIds, currentRecord, disabled, onRequestOpen, onSaved }: {
  selectedIds: Set<string>
  currentRecord?: CurrentProduction
  disabled: boolean
  onRequestOpen: (run: () => void) => void
  onSaved: (ids: string[]) => Promise<unknown>
}) {
  const [targets, setTargets] = useState<{ ids: string[]; currentRecord?: CurrentProduction } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function submit(reason?: string) {
    if (!targets || busy) return
    setBusy(true)
    setError(null)
    try {
      await requestJson('/api/supplier-contracts/return-modification', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ recordIds: targets.ids, fromProduction: true, reason }),
      })
      setTargets(null)
      await onSaved(targets.ids)
    } catch (failure) {
      setError(readableApiError(failure, '退回失败，请核对生产单归属、关联的合同与结单状态。'))
    } finally {
      setBusy(false)
    }
  }
  const buttonLabel = productionReturnLabels.reviseDetails
  const confirmationTarget = targets?.currentRecord
    ? (targets.currentRecord.businessId || '当前生产单') + '（SKU ' + (targets.currentRecord.sku || '未填写') + '）'
    : '所选 ' + (targets?.ids.length ?? 0) + ' 条生产单'
  return <>
    <WorkspaceActionButton icon={Undo2} disabled={disabled || busy || !selectedIds.size || selectedIds.size > 100}
      title={currentRecord ? '由本单跟单员修改后重新提交' : '一次最多办理 100 条生产单，由各单的跟单员修改后重新提交'} onClick={() => {
        const ids = [...selectedIds]
        onRequestOpen(() => { setError(null); setTargets({ ids, currentRecord }) })
      }}>{buttonLabel}</WorkspaceActionButton>
    {targets && <ConfirmDialog title={buttonLabel} variant="warning"
      message={confirmationTarget + '将回到「跟单确认供应商」。关联工费退回跟单员，关联合同改为「待提交变更」。保留原工费和合同历史，通知采购员与报价员。'}
      reasonRequired reasonLabel="退回原因" confirmLabel="确认退回" busy={busy} error={error}
      onCancel={() => { if (!busy) setTargets(null) }} onConfirm={submit} />}
  </>
}
