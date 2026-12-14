import { useState } from 'react'
import { Undo2 } from 'lucide-react'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { ConfirmDialog } from './ConfirmDialog'
import { WorkspaceActionButton } from './WorkspaceActionButton'

export function ProductionContractReturn({ selectedIds, disabled, onRequestOpen, onSaved }: {
  selectedIds: Set<string>
  disabled: boolean
  onRequestOpen: (run: () => void) => void
  onSaved: () => Promise<unknown>
}) {
  const [targets, setTargets] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function submit(reason?: string) {
    if (!targets || busy) return
    setBusy(true)
    setError(null)
    try {
      await requestJson('/api/supplier-contracts/return-modification', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ recordIds: targets, fromProduction: true, reason }),
      })
      setTargets(null)
      await onSaved()
    } catch (failure) {
      setError(readableApiError(failure, '退回失败，请核对生产单归属、关联的合同与结单状态。'))
    } finally {
      setBusy(false)
    }
  }
  return <>
    <WorkspaceActionButton icon={Undo2} disabled={disabled || busy || !selectedIds.size || selectedIds.size > 100}
      title="一次最多退回100条生产单的关联合同" onClick={() => {
        const ids = [...selectedIds]
        onRequestOpen(() => { setError(null); setTargets(ids) })
      }}>合同退回修改</WorkspaceActionButton>
    {targets && <ConfirmDialog title="合同退回修改" variant="warning"
      message={`所选 ${targets.length} 条生产单将回到「跟单提交供应商」，关联合同改为「待提交变更」。保留原工费和合同历史，通知采购员与报价员。`}
      reasonRequired reasonLabel="退回原因" confirmLabel="确认退回修改" busy={busy} error={error}
      onCancel={() => { if (!busy) setTargets(null) }} onConfirm={submit} />}
  </>
}
