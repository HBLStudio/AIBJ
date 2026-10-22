import { ProductionOrderGridDialog } from './ProductionOrderGridDialog'

export function ProductionManualDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (orderId: string) => void }) {
  return <ProductionOrderGridDialog onClose={onClose} onCreated={onCreated} />
}
