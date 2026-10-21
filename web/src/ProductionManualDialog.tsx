import { requestJson } from './apiClient'
import { ProductionOrderDialog, type ProductionOrderInput } from './ProductionOrderDialog'

export function ProductionManualDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (orderId: string) => void }) {
  const submit = async (input: ProductionOrderInput) => {
    const { attachments = [], ...fields } = input
    const payload = new FormData()
    payload.append('payload', JSON.stringify({ ...fields, orderType: fields.orderType[0] }))
    attachments.forEach(({ slot, file }) => payload.append(slot, file, file.name))
    const result = await requestJson<{ orderId: string }>('/api/production-workspace', { method: 'POST', body: payload })
    onCreated(result.orderId)
  }

  return <ProductionOrderDialog quote={null} onClose={onClose} onSubmit={submit} />
}
