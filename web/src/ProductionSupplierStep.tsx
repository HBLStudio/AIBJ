import { useState, type ComponentProps } from 'react'
import { productionSameOwnerSupplierStep } from '../../shared/production-field-editing'
import { productionSupplierDetailsMissingFields } from '../../shared/production-supplier-details'
import { ProductionConfirmSupplierDialog } from './ProductionConfirmSupplierDialog'
import { ProductionDetailSection } from './ProductionDetailSection'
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
  const sameOwner = productionSameOwnerSupplierStep(detail.status, detail.salesperson?.unionId, detail.handler?.unionId || (typeof payload.handlerId === 'string' ? payload.handlerId : null))
  const missing = sameOwner ? productionSupplierDetailsMissingFields(detail.orderType, payload) : []
  const owner = detail.salesperson?.name || detail.handler?.name
  const choice = (value: unknown) => value === true || value === 'true' ? '需要' : value === false || value === 'false' ? '不需要' : '未记录（沿用原流程）'
  const quantity = payload.orderQuantity ?? (!sameOwner ? detail.orderQuantity : null)
  const fields = [
    { label: '订单类型', value: detail.orderType || '未选择', empty: '未选择' },
    { label: '下单数量', value: typeof quantity === 'number' || typeof quantity === 'string' && quantity.trim() ? String(quantity) : '未填写', empty: '未填写' },
    { label: '是否需要提供产品影像', value: detail.orderType === '串珠款' ? '不适用' : choice(payload.needsProductImages), empty: '未选择' },
    ...(detail.orderType === '大货' ? [{ label: '需要确认版种', value: choice(payload.needsMold), empty: '未选择' }] : []),
  ]
  return <ProductionConfirmSupplierDialog {...dialog} finalImages={{ ...dialog.finalImages, sourceSynced: detail.finalConfirmationFromCad || detail.designSourceSync }} busy={dialog.busy || saving} continueDisabled={missing.length > 0}>
    {missing.length > 0 && canEditSalesFields
      ? <ProductionSupplierOrderDetails key={detail.id} detail={detail} payload={payload} busy={dialog.busy} beforeSave={beforeSave} onRefresh={onRefresh} onBusyChange={setSaving} onDirtyChange={onDirtyChange} />
      : <ProductionDetailSection title="订单资料">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))]">
          {fields.map(({ label, value, empty }) => <div key={label} className="min-w-0 rounded-control border border-border bg-surface-muted px-3 py-2"><dt className="text-muted">{label}</dt><dd className={missing.includes(label) ? 'mt-1 font-medium text-danger' : 'mt-1 font-medium text-ink'}>{missing.includes(label) ? empty : value}</dd></div>)}
        </dl>
        {missing.length > 0 && <p className="mt-3 text-sm leading-6 text-muted">当前账号可确认供应商，但不能修改这笔订单的上述资料。{owner ? `请由本单业务员／跟单员「${owner}」补齐标红项并保存。` : '请由有权维护本单业务资料的人员补齐标红项并保存。'}保存后请重新打开本窗口。</p>}
      </ProductionDetailSection>}
  </ProductionConfirmSupplierDialog>
}
