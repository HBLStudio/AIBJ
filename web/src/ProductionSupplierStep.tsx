import { useState, type ComponentProps } from 'react'
import { productionSupplierDetailsMissing } from '../../shared/production-supplier-details'
import { ProductionConfirmSupplierDialog } from './ProductionConfirmSupplierDialog'
import { ProductionSupplierOrderDetails } from './ProductionSupplierOrderDetails'
import type { ProductionDetail } from './productionWorkspaceTypes'

export function ProductionSupplierStep({ detail, canEditSalesFields, beforeSave, onRefresh, onDirtyChange, ...dialog }: Omit<ComponentProps<typeof ProductionConfirmSupplierDialog>, 'children' | 'continueDisabled'> & {
  detail: ProductionDetail
  canEditSalesFields: boolean
  beforeSave: () => Promise<boolean>
  onRefresh: () => Promise<unknown>
  onDirtyChange: (dirty: boolean) => void
}) {
  const [saving, setSaving] = useState(false)
  const payload = detail.payload && typeof detail.payload === 'object' && !Array.isArray(detail.payload) ? detail.payload as Record<string, unknown> : {}
  const sameOwner = Boolean(detail.salesperson?.unionId && detail.salesperson.unionId === detail.handler?.unionId)
  const missing = sameOwner && productionSupplierDetailsMissing(detail.orderType, payload)
  return <ProductionConfirmSupplierDialog {...dialog} finalImages={{ ...dialog.finalImages, sourceSynced: detail.finalConfirmationFromCad || detail.designSourceSync }} busy={dialog.busy || saving} continueDisabled={missing}>
    {missing && <ProductionSupplierOrderDetails key={detail.id} detail={detail} payload={payload} canEdit={canEditSalesFields} busy={dialog.busy} beforeSave={beforeSave} onRefresh={onRefresh} onBusyChange={setSaving} onDirtyChange={onDirtyChange} />}
  </ProductionConfirmSupplierDialog>
}
