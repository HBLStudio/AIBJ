import type { ReactNode } from 'react'
import { LockKeyhole, PencilLine } from 'lucide-react'
import { ClampedTextarea } from './ClampedTextarea'
import { ProductionAttachmentStrip } from './ProductionAttachmentStrip'
import { ProductionProductInfoHeading } from './ProductionProductInfoHeading'
import { ProductionDetailSection } from './ProductionDetailSection'
import { ProductionMabangNumber } from './ProductionMabangNumber'
import { productionPayloadText, type ProductionDetail } from './productionWorkspaceTypes'
import type { useProductionAssignmentDetails } from './useProductionAssignmentDetails'
import { ProductionDetailBusinessFields } from './ProductionDetailBusinessFields'

type Owner = 'business' | 'follower'

function ComparisonField({ label, shortLabel, owner, required = false, children }: {
  label: string
  shortLabel: string
  owner: Owner
  required?: boolean
  children: ReactNode
}) {
  const business = owner === 'business'
  const cardClass = business ? 'border-[#c3d2e3] bg-[#eaf1f8]' : 'border-[#b4ddca] bg-[#e7f6ee]'
  const labelClass = business ? 'text-[#35536d]' : 'text-[#315a4c]'
  const badgeClass = business ? 'bg-[#dce7f3] text-[#35536d]' : 'bg-[#d0efdf] text-[#087f68]'
  return <div role="group" aria-label={(business ? '业务填写：' : '跟单填写：') + shortLabel} className={'min-w-0 rounded-lg border p-3.5 ' + cardClass}>
    <label className="block min-w-0">
      <span className={'mb-2 flex min-h-6 flex-wrap items-center justify-between gap-2 text-sm font-medium ' + labelClass}>
        <span>{label}{required && <span aria-hidden="true" className="ml-1 text-danger">*</span>}</span>
        <span aria-hidden="true" className={'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ' + badgeClass}>
          {business ? <LockKeyhole size={11} /> : <PencilLine size={11} />}{business ? '业务资料' : '跟单录入'}
        </span>
      </span>
      {children}
    </label>
  </div>
}

function CompareReadValue({ value, owner }: { value: string | null | undefined; owner: Owner }) {
  const business = owner === 'business'
  const tone = business ? 'border-[#c3d2e3] bg-[#f1f5f9] text-[#405967]' : 'border-[#b7d8ca] bg-[#eff8f3] text-[#36564b]'
  return <div className={'flex min-h-11 min-w-0 items-center rounded-lg border px-3 text-sm ' + tone}>{value?.trim() ? value : '—'}</div>
}

function ReadValue({ value }: { value: string | null | undefined }) {
  return <div className="flex min-h-11 min-w-0 items-center rounded-lg border border-[#e2ebe7] bg-[#fbfdfc] px-3 text-sm text-[#30434a]">{value?.trim() ? value : '—'}</div>
}

function EditValue({ label, value, disabled, required = false, onChange }: {
  label: string; value: string; disabled: boolean; required?: boolean; onChange: (value: string) => void
}) {
  return <input aria-label={label} value={value} disabled={disabled} aria-required={required || undefined} onChange={(event) => onChange(event.target.value)} className={'h-11 w-full rounded-lg border px-3 text-sm outline-none ' + (disabled ? 'border-[#b7d8ca] bg-[#eff8f3] text-[#36564b]' : 'border-[#b7d8ca] bg-white text-[#30434a] focus:border-[#087f68] focus:ring-2 focus:ring-[#087f68]/10')} />
}

export function ProductionDetailStatusProductInfo({
  detail, businessDraft, sku, productionRequirements, followerSku, followerRequirements, canSalesAct, canFollowAct, busy,
  onSkuChange, onProductionRequirementsChange, onFollowerSkuChange, onFollowerRequirementsChange,
}: {
  detail: ProductionDetail; sku: string; productionRequirements: string; followerSku: string; followerRequirements: string
  canSalesAct: boolean; canFollowAct: boolean; busy: boolean
  businessDraft?: ReturnType<typeof useProductionAssignmentDetails>
  onSkuChange: (value: string) => void; onProductionRequirementsChange: (value: string) => void
  onFollowerSkuChange: (value: string) => void; onFollowerRequirementsChange: (value: string) => void
}) {
  canFollowAct = canFollowAct && !detail.designSourceSync
  const locked = busy || (detail.voided && !detail.canEditAcrossWorkflow)
  const editBusiness = detail.canEditAcrossWorkflow && canSalesAct && businessDraft
  const editFollowerContract = !editBusiness && Boolean(detail.canEditFollowerContractFields) && canFollowAct && Boolean(businessDraft)
  const supplier = productionPayloadText(detail.payload, 'supplier')
  const followerFieldsRequired = detail.status === '待确认供应商' && canFollowAct
  return <section id="production-product-info" aria-label="生产资料" className="pt-2" style={{ scrollMarginTop: '88px' }}>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3"><ProductionProductInfoHeading detail={detail} /></div>
    <ProductionAttachmentStrip detail={detail} />
    {detail.designSourceSync && <p className="mt-3 text-sm text-muted">跟单SKU、跟单生产要求和合同确认图自动同步，只读；请维护对应的业务SKU、业务生产要求或CAD图。</p>}
    <div className="mt-4 space-y-4">
      <section aria-label="生产资料对比" className="space-y-4">
        <div className="grid gap-3 md:grid-cols-2">
          <ComparisonField owner="business" shortLabel="生产要求" label="生产要求（业务填写）">
            <ClampedTextarea value={productionRequirements} readOnly={!canSalesAct || locked} placeholder={canSalesAct ? '填写生产要求' : '暂无生产要求'} onChange={canSalesAct ? onProductionRequirementsChange : undefined} />
          </ComparisonField>
          <ComparisonField owner="follower" shortLabel="生产要求" label="生产要求（跟单填写）" required={followerFieldsRequired}>
            <ClampedTextarea value={followerRequirements} readOnly={!canFollowAct || locked} required={followerFieldsRequired} placeholder={canFollowAct ? '填写跟单生产要求' : '暂无跟单生产要求'} onChange={canFollowAct ? onFollowerRequirementsChange : undefined} />
          </ComparisonField>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <ComparisonField owner="business" shortLabel="SKU" label="业务SKU">
            {canSalesAct ? <EditValue label="业务SKU" value={sku} disabled={locked} onChange={onSkuChange} /> : <CompareReadValue value={detail.sku} owner="business" />}
          </ComparisonField>
          <ComparisonField owner="follower" shortLabel="SKU" label="跟单SKU" required={followerFieldsRequired}>
            {canFollowAct ? <EditValue label="跟单SKU" value={followerSku} required={followerFieldsRequired} disabled={locked} onChange={onFollowerSkuChange} /> : <CompareReadValue value={detail.followerSkuVisible === false ? '待采购下单后显示' : followerSku} owner="follower" />}
          </ComparisonField>
        </div>
      </section>
      {editBusiness
        ? <ProductionDetailBusinessFields detail={detail} draft={businessDraft} busy={busy} />
        : editFollowerContract && businessDraft
          ? <ProductionDetailBusinessFields detail={detail} draft={businessDraft} busy={busy} followerOnly />
          : (!canSalesAct || detail.status !== '待指派跟单员') && <ProductionDetailSection title="业务补充资料">
        <div className="grid gap-3 md:grid-cols-2">
          <ProductionMabangNumber key={detail.id} detail={detail} busy={busy} />
          <label className="block min-w-0 text-sm text-[#52645c]">预计大货数量<ReadValue value={productionPayloadText(detail.payload, 'expectedQuantity')} /></label>
          <label className="block min-w-0 text-sm text-[#52645c]">客户售价<ReadValue value={detail.salePrice ? `${detail.salePrice.amount} ${detail.salePrice.currency}` : productionPayloadText(detail.payload, 'salePrice') ? `${productionPayloadText(detail.payload, 'salePrice')} ${productionPayloadText(detail.payload, 'saleCurrency') || 'CNY'}` : ''} /></label>
          <label className="block min-w-0 text-sm text-[#52645c]">客户版费（RMB）<ReadValue value={productionPayloadText(detail.payload, 'customerVersionFee')} /></label>
          {productionPayloadText(detail.payload, 'remark') && <div className="md:col-span-2"><label className="block min-w-0 text-sm text-[#52645c]">业务备注<ClampedTextarea value={productionPayloadText(detail.payload, 'remark')} readOnly placeholder="暂无备注" /></label></div>}
        </div>
      </ProductionDetailSection>}
      {detail.canSeeSupplier && supplier && <ProductionDetailSection title="供应商"><ReadValue value={supplier} /></ProductionDetailSection>}
      {!editBusiness && detail.quoteDetails && <ProductionDetailSection title="报价明细"><ClampedTextarea value={detail.quoteDetails} readOnly placeholder="暂无报价明细" /></ProductionDetailSection>}
    </div>
  </section>
}
