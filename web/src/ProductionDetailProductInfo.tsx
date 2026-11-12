import type { ReactNode } from 'react'
import { ClampedTextarea } from './ClampedTextarea'
import { ProductionAttachmentStrip } from './ProductionAttachmentStrip'
import { ProductionProductInfoHeading } from './ProductionProductInfoHeading'
import { ProductionDetailStatusProductInfo } from './ProductionDetailStatusProductInfo'
import { ProductionMabangNumber } from './ProductionMabangNumber'
import { productionPayloadText, type ProductionDetail } from './productionWorkspaceTypes'
import type { useProductionAssignmentDetails } from './useProductionAssignmentDetails'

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

export function ProductionDetailProductInfo({
  detail,
  businessDraft,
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
  businessDraft?: ReturnType<typeof useProductionAssignmentDetails>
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
  canFollowAct = canFollowAct && !detail.designSourceSync
  const locked = busy || (detail.voided && !detail.canEditAcrossWorkflow)
  const supplier = productionPayloadText(detail.payload, 'supplier')
  const followerFieldsRequired = detail.status === '待确认供应商' && canFollowAct
  if (detail.status !== '待指派跟单员') return <ProductionDetailStatusProductInfo detail={detail} businessDraft={businessDraft} sku={sku} productionRequirements={productionRequirements} followerSku={followerSku} followerRequirements={followerRequirements} canSalesAct={canSalesAct} canFollowAct={canFollowAct} busy={busy} onSkuChange={onSkuChange} onProductionRequirementsChange={onProductionRequirementsChange} onFollowerSkuChange={onFollowerSkuChange} onFollowerRequirementsChange={onFollowerRequirementsChange} />

  return (
    <section id="production-product-info" aria-label="生产资料" className="pt-2" style={{ scrollMarginTop: '88px' }}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <ProductionProductInfoHeading detail={detail} />
      </div>
      <ProductionAttachmentStrip detail={detail} />
      {detail.designSourceSync && <p className="mt-3 text-sm text-muted">跟单 SKU、跟单生产要求和最终确认图片自动同步，只读；请维护对应的业务 SKU、业务生产要求或 CAD 图。</p>}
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
          {(!canSalesAct || detail.status !== '待指派跟单员') && <section aria-label="业务补充资料" className="grid gap-3 md:grid-cols-2">
            <ProductionMabangNumber key={detail.id} detail={detail} busy={busy} />
            <Field label="预计大货数量"><ReadValue value={productionPayloadText(detail.payload, 'expectedQuantity')} /></Field>
            <Field label="售价"><ReadValue value={detail.salePrice ? `${detail.salePrice.amount} ${detail.salePrice.currency}` : productionPayloadText(detail.payload, 'salePrice') ? `${productionPayloadText(detail.payload, 'salePrice')} ${productionPayloadText(detail.payload, 'saleCurrency') || 'CNY'}` : ''} /></Field>
            <Field label="收取客户的版费（RMB）"><ReadValue value={productionPayloadText(detail.payload, 'customerVersionFee')} /></Field>
            <div className="md:col-span-2"><Field label="生产单业务备注"><ClampedTextarea value={productionPayloadText(detail.payload, 'remark') || detail.remark || ''} readOnly placeholder="暂无备注" /></Field></div>
          </section>}
          {detail.canSeeSupplier && supplier && <div className="grid gap-3 md:grid-cols-2"><Field label="供应商"><ReadValue value={supplier} /></Field></div>}
          {detail.quoteDetails ? (
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-text">报价格明细</span>
              <ClampedTextarea value={detail.quoteDetails} readOnly placeholder="暂无报价格明细" />
            </label>
          ) : null}
        </div>
      </div>
    </section>
  )
}
