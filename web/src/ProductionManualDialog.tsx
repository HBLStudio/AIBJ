import { useState } from 'react'
import { requestJson } from './apiClient'
import { ManualProductionOrderImport } from './ManualProductionOrderImport'
import { ProductionOrderDialog, type ProductionOrderInput } from './ProductionOrderDialog'

export function ProductionManualDialog({ onClose, onCreated, onImported }: { onClose: () => void; onCreated: (orderId: string) => void; onImported: () => void }) {
  const [mode, setMode] = useState<'single' | 'bulk'>('single')
  const submit = async (input: ProductionOrderInput) => {
    const { attachments = [], ...fields } = input
    const payload = new FormData()
    payload.append('payload', JSON.stringify({ ...fields, orderType: fields.orderType[0] }))
    attachments.forEach(({ slot, file }) => payload.append(slot, file, file.name))
    const result = await requestJson<{ orderId: string }>('/api/production-workspace', { method: 'POST', body: payload })
    onCreated(result.orderId)
  }

  return <>
    <div hidden={mode !== 'single'}><ProductionOrderDialog quote={null} active={mode === 'single'} onClose={onClose} onSubmit={submit} onSwitchToBulk={() => setMode('bulk')} /></div>
    <div hidden={mode !== 'bulk'}><ManualProductionOrderImport onClose={onClose} onCreated={onImported} onSwitchToManual={() => setMode('single')} /></div>
  </>
}
