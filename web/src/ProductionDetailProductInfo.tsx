import type { ReactNode } from 'react'
import { ClampedTextarea } from './ClampedTextarea'
import { PersonBadge } from './PersonBadge'
import { ProductionAttachmentStrip } from './ProductionAttachmentStrip'
import { ProductionProductInfoHeading } from './ProductionProductInfoHeading'
import { shouldShowProductionDetailPerson } from './productionDetailPeople'
import { productionPayloadText, type ProductionDetail, type ProductionPerson } from './productionWorkspaceTypes'

function Field({ label, required = false, children }: { label: string; required?: boolean; children: ReactNode }) {
  return <label className="block min-w-0"><span className="mb-1.5 block text-sm font-medium text-text">{label}{required && <span aria-hidden="true" className="ml-1 text-danger">*</span>}</span>{children}</label>
}

function ReadValue({ value }: { value: string | null | undefined }) {
  return <div className="flex min-h-10 items-center rounded-control bg-surface-muted px-3 text-sm text-ink">{value?.trim() ? value : '—'}</div>
}

function EditValue({
  label,
  value,
  disabled,
  required = false,
  onChange,
}: {
  label: string
  value: string
  disabled: boolean
  required?: boolean
  onChange: (value: string) => void
}) {
  return (
    <input
      aria-label={label}
      value={value}
      disabled={disabled}
      aria-required={required || undefined}
      onChange={(event) => onChange(event.target.value)}
      className={`h-10 w-full rounded-control border border-border px-3 text-sm text-ink outline-none ${disabled ? 'bg-surface-muted' : 'bg-surface focus:border-focus focus:ring-2 focus:ring-brand-surface'}`}
    />
  )
}

function PersonField({ label, person }: { label: string; person?: ProductionPerson | null }) {
  return (
    <Field label={label}>
      {person?.name || person?.unionId
        ? <PersonBadge person={{ unionId: person.unionId, name: person.name || person.unionId }} />
        : <span className="text-sm text-muted">未分配</span>}
    </Field>
  )
}

export function ProductionDetailProductInfo({
  detail,
  sku,
  productionRequirements,
  followerSku,
  followerRequirements,
  canSalesAct,
  canFollowAct,
  busy,
  onSkuChange,
  onProductionRequirementsChange,
  onFollowerSkuChange,
  onFollowerRequirementsChange,
}: {
  detail: ProductionDetail
  sku: string
  productionRequirements: string
  followerSku: string
  followerRequirements: string
  canSalesAct: boolean
  canFollowAct: boolean
  busy: boolean
  onSkuChange: (value: string) => void
  onProductionRequirementsChange: (value: string) => void
  onFollowerSkuChange: (value: string) => void
  onFollowerRequirementsChange: (value: string) => void
}) {
  const locked = busy || detail.voided
  const supplier = productionPayloadText(detail.payload, 'supplier')
  const followerFieldsRequired = detail.status === '待确认供应商' && canFollowAct

  return (
    <section id="production-product-info" aria-label="生产资料" className="border-t border-border pt-5" style={{ scrollMarginTop: '88px' }}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <ProductionProductInfoHeading detail={detail} />
      </div>
      <ProductionAttachmentStrip detail={detail} />
      <div className="mt-4 space-y-5">
        <section aria-label="生产资料对比" className="space-y-4">
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="生产要求（业务填写）">
              <ClampedTextarea
                value={productionRequirements}
                readOnly={!canSalesAct || locked}
                placeholder={canSalesAct ? '填写生产要求' : '暂无生产要求'}
                onChange={canSalesAct ? onProductionRequirementsChange : undefined}
              />
            </Field>
            <Field label="生产要求（跟单填写）" required={followerFieldsRequired}>
              <ClampedTextarea
                value={followerRequirements}
                readOnly={!canFollowAct || locked}
                required={followerFieldsRequired}
                placeholder={canFollowAct ? '填写跟单生产要求' : '暂无跟单生产要求'}
                onChange={canFollowAct ? onFollowerRequirementsChange : undefined}
              />
            </Field>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="业务 SKU">
              {canSalesAct
                ? <EditValue label="业务 SKU" value={sku} disabled={locked} onChange={onSkuChange} />
                : <ReadValue value={detail.sku} />}
            </Field>
            <Field label="跟单 SKU" required={followerFieldsRequired}>
              {canFollowAct
                ? <EditValue label="跟单 SKU" value={followerSku} required={followerFieldsRequired} disabled={locked} onChange={onFollowerSkuChange} />
                : detail.followerSkuVisible === false
                  ? <ReadValue value="待采购下单后显示" />
                  : <ReadValue value={followerSku} />}
            </Field>
          </div>
        </section>
        <div className="space-y-3">
          {detail.canSeeSupplier && supplier && <div className="grid gap-3 md:grid-cols-2"><Field label="供应商"><ReadValue value={supplier} /></Field></div>}
          {detail.quoteDetails ? (
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-text">报价格明细</span>
              <ClampedTextarea value={detail.quoteDetails} readOnly placeholder="暂无报价格明细" />
            </label>
          ) : null}
          {(shouldShowProductionDetailPerson(detail.syncStatus, detail.salesperson) || shouldShowProductionDetailPerson(detail.syncStatus, detail.handler)) && (
            <div className="grid gap-3 md:grid-cols-2">
              {shouldShowProductionDetailPerson(detail.syncStatus, detail.salesperson) && <PersonField label="业务员" person={detail.salesperson} />}
              {shouldShowProductionDetailPerson(detail.syncStatus, detail.handler) && <PersonField label="跟单员" person={detail.handler} />}
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
