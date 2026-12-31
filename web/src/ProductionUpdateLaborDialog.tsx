import { useEffect, useState } from 'react'
import { requestJson } from './apiClient'
import { requestBatchPreflight, type BatchPreflightResult } from './batchPreflight'
import { ConfirmDialog } from './ConfirmDialog'
import { readableApiError } from './errorMessages'
import { productionReturnLabels } from './productionRowAction'

export function ProductionUpdateLaborDialog({ ids, onCancel, onSaved }: {
  ids: string[]
  onCancel: () => void
  onSaved: () => void
}) {
  const [result, setResult] = useState<BatchPreflightResult | null>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    requestBatchPreflight('production.update_labor', ids, controller.signal)
      .then(next => {
        if (!controller.signal.aborted) setResult(next)
      })
      .catch(failure => {
        if (!controller.signal.aborted) setError(readableApiError(failure, '生产单核对失败，请稍后重试。'))
      })
    return () => controller.abort()
  }, [ids])

  const eligible = result && !result.ineligible.length && result.eligible.length === ids.length
    && result.eligible.every((item, index) => item.id === ids[index])
  async function submit() {
    if (!eligible || busy) return
    setBusy(true)
    setError(null)
    try {
      await requestJson('/api/production-orders/update-labor', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ recordIds: ids, ...(reason.trim() ? { reason: reason.trim() } : {}) }),
      })
      onSaved()
    } catch (failure) {
      setError(readableApiError(failure, '退回失败，请核对生产单后重试。'))
      setBusy(false)
    }
  }

  return <ConfirmDialog title={productionReturnLabels.recalculateLabor} variant="warning" confirmLabel="确认退回"
    message={eligible
      ? '所选 ' + ids.length + ' 条生产单分别由本单报价员重新核算工费。未结单的生产流程回到「工费核算中」，已结单的生产单继续归在「结单」。关联合同改为「待提交变更」，原工费和合同历史保留。系统会通知报价员。'
      : result ? '本次未提交。请核对以下生产单后重新选择。' : error ? '本次未提交。' : '正在核对生产单和关联合同…'}
    confirmDisabled={!eligible} busy={busy} error={error} onCancel={onCancel} onConfirm={submit}>
    {result && <ul className="max-h-[24dvh] space-y-1 overflow-y-auto break-words text-sm" aria-label="本次生产单">
      {eligible ? result.eligible.map(item => <li key={item.id}>{item.businessNo} · SKU：{item.sku || '未填写'}</li>)
        : result.ineligible.map(item => <li key={item.id}>{item.businessNo}{item.sku && ` · SKU：${item.sku}`}<p className="text-danger">{item.reason}</p></li>)}
    </ul>}
    {eligible && <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-text">重新核算说明（选填）</span>
      <textarea rows={3} maxLength={2000} disabled={busy} value={reason} onChange={event => setReason(event.target.value)}
        placeholder="填写需要重新核算的内容" className="w-full resize-y rounded-control border border-border bg-surface px-3 py-2 text-sm text-ink focus:border-brand focus:ring-2 focus:ring-brand-surface-hover" />
    </label>}
  </ConfirmDialog>
}
