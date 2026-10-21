import { useEffect, useState } from 'react'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { loadProductionOrderHandlers, ProductionOrderDialog, type ProductionOrderInput } from './ProductionOrderDialog'

export function ProductionManualDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (orderId: string) => void }) {
  const [handlers, setHandlers] = useState<Array<{ unionId: string; name: string; avatarUrl?: string | null }>>([])
  const [error, setError] = useState('')

  useEffect(() => {
    void loadProductionOrderHandlers().then(setHandlers).catch((cause) => setError(readableApiError(cause, '跟单员列表加载失败。')))
  }, [])

  const submit = async (input: ProductionOrderInput) => {
    const { attachments = [], ...fields } = input
    const payload = new FormData()
    payload.append('payload', JSON.stringify({ ...fields, orderType: fields.orderType[0] }))
    attachments.forEach(({ slot, file }) => payload.append(slot, file, file.name))
    const result = await requestJson<{ orderId: string }>('/api/production-workspace', { method: 'POST', body: payload })
    onCreated(result.orderId)
  }

  return (
    <>
      {error && <p className="sr-only" role="alert">{error}</p>}
      <ProductionOrderDialog quote={null} handlers={handlers} onClose={onClose} onSubmit={submit} />
    </>
  )
}
