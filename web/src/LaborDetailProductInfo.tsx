import type { ReactNode } from 'react'
import { Ban, Info } from 'lucide-react'
import { StatusBadge } from './StatusBadge'
import { ClampedTextarea } from './ClampedTextarea'
import { FieldSelect } from './FieldSelect'
import { LaborDetailImagePane } from './LaborDetailImagePane'
import { PersonBadge } from './PersonBadge'
import { isWithdrawnContract, withdrawnContractCardClass } from './contractTypes'
import { type LaborDetail, type LaborImageTab, type LaborPerson } from './laborTypes'
import { MATERIAL_OPTIONS, STYLE_OPTIONS } from './quoteImport'
import { castingWeightFieldValue, QUALITY_OPTIONS, qualityRequirementValue } from './quote-detail-format'
import { QuoteLinkField } from './QuoteLinkField'
import { QuoteSilverPriceField } from './QuoteSilverPriceField'
import { parseQuoteLinks, pricingInputClass, SEMI_FINISHED_WEIGHT_HINT, serializeQuoteLinks } from './quotePricingFields'
import { hasCastingWeight } from '../../shared/casting-rules'
import { isGoldMaterial, isSilverMaterial, supportsSemiFinishedWeight } from '../../shared/quote-calculation'

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block min-w-0"><span className="mb-1.5 block text-sm font-medium text-text">{label}</span>{children}</label>
}

function PersonField({ label, person }: { label: string; person?: LaborPerson | null }) {
  return <Field label={label}>{person?.name ? <PersonBadge person={person} /> : <span className="text-sm text-muted">未分配</span>}</Field>
}

function ReadValue({ value }: { value: string | null | undefined }) {
  return <div className="flex min-h-10 items-center rounded-md border border-border bg-surface-muted px-3 text-sm text-ink">{value?.trim() ? value : '—'}</div>
}
function EditValue({
  value,
  onChange,
  maxLength,
  placeholder,
  invalid = false,
}: {
  value: string
  onChange: (value: string) => void
  maxLength?: number
  placeholder?: string
  invalid?: boolean
}) {
  return (
    <input
      value={value}
      maxLength={maxLength}
      placeholder={placeholder}
      aria-invalid={invalid || undefined}
      onChange={(event) => onChange(event.target.value)}
      className={`min-h-10 w-full rounded-control border bg-surface px-3 text-sm text-ink outline-none transition-colors ${invalid ? 'border-[#d99180] focus:border-[#a94a36] focus:ring-2 focus:ring-[#f4c8be]' : 'border-border focus:border-brand focus:ring-2 focus:ring-brand-surface-hover'}`}
    />
  )
}

function QuoteDrivenSummary({ detail, canEdit, draft, onDraftChange }: { detail: LaborDetail; canEdit: boolean; draft?: Record<string, string>; onDraftChange?: (key: string, value: string) => void }) {
  const material = draft?.材质 ?? detail.material ?? ''
  const style = draft?.款式 ?? detail.style ?? ''
  return <div className="grid gap-3 md:grid-cols-2">
    <label className="block"><span className="mb-1.5 block text-sm font-medium text-text">材质</span><FieldSelect ariaLabel="材质" disabled={!canEdit} value={material} options={MATERIAL_OPTIONS} onChange={(value) => onDraftChange?.('材质', value)} /></label>
    <label className="block"><span className="mb-1.5 block text-sm font-medium text-text">款式</span><FieldSelect ariaLabel="款式" disabled={!canEdit} value={style} options={STYLE_OPTIONS} onChange={(value) => onDraftChange?.('款式', value)} /></label>
  </div>
}

export function LaborDetailProductInfo({
  detail,
  imageTab,
  imageIndex,
  onSelectTab,
  onSelectImage,
  showFinalConfirmationImages,
  actions,
  canEdit,
  canEditSku,
  skuError,
  canEditGramWeight,
  canEditProductionRequirements,
  canManageSilverPrice,
  draft,
  onDraftChange,
}: {
  detail: LaborDetail
  imageTab: LaborImageTab
  imageIndex: number
  onSelectTab: (tab: LaborImageTab) => void
  onSelectImage: (index: number) => void
  showFinalConfirmationImages?: boolean
  actions?: ReactNode
  canEdit?: boolean
  canEditSku?: boolean
  skuError?: string | null
  canEditGramWeight?: boolean
  canEditProductionRequirements?: boolean
  canManageSilverPrice?: boolean
  draft?: Record<string, string>
  onDraftChange?: (key: string, value: string) => void
}) {
  const material = draft?.材质 ?? detail.material ?? ''
  const style = draft?.款式 ?? detail.style ?? ''
  const showSemiFinishedWeight = supportsSemiFinishedWeight(material, style)
  const showSilverPrice = isSilverMaterial(material)
  const showGoldPrice = isGoldMaterial(material)
  const quality = qualityRequirementValue(draft?.品质要求 ?? detail.qualityRequirement)
  const qualityOptions = (QUALITY_OPTIONS as readonly string[]).includes(quality) ? QUALITY_OPTIONS : [...QUALITY_OPTIONS, quality]
  const editable = Boolean(canEdit)
  const inputClass = pricingInputClass(editable)
  const silverSource = draft?.银价来源 === 'manual' ? 'manual' : 'auto'
  const links = parseQuoteLinks(draft?.链接 ?? detail.quoteLink)
  const withdrawn = isWithdrawnContract(detail.contractStatus)
  const voided = detail.laborStatus === '已作废'
  return <div id="labor-product-info" data-withdrawn={withdrawn ? 'true' : undefined} data-voided={voided ? 'true' : undefined} className={`rounded-lg border p-4 shadow-[0_1px_2px_rgba(15,23,42,0.035)] ${withdrawn ? withdrawnContractCardClass : 'border-border bg-white'}`} style={{ scrollMarginTop: '88px' }}>
    <div className="sticky top-0 z-20 -mx-4 mb-3 flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle bg-white/95 px-4 py-3 backdrop-blur">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold text-ink">产品信息</h2>
        {voided && <StatusBadge status="已作废">已作废</StatusBadge>}
      </div>
      {actions && <div data-workspace-action-bar className="flex flex-wrap items-center justify-end gap-2">{actions}</div>}
    </div>
    {voided && (
      <div role="status" className="mb-3 flex items-center gap-2 rounded-md border border-[#f4c8be] bg-[#fff7f5] px-3 py-2 text-sm text-[#a94a36]">
        <Ban size={15} className="shrink-0" aria-hidden="true" />
        <span>关联生产单已作废，该工费单已同步作废，仅保留历史记录供查看。</span>
      </div>
    )}
    <div className="grid gap-4 lg:grid-cols-2">
      <LaborDetailImagePane detail={detail} imageTab={imageTab} imageIndex={imageIndex} onSelectTab={onSelectTab} onSelectImage={onSelectImage} showFinalConfirmationImages={showFinalConfirmationImages} />
      <div className="space-y-3">
        {detail.isDirectDesignDevSkuEditable && (
          <Field label="SKU">
            {canEditSku ? (
              <>
                <EditValue
                  value={draft?.SKU ?? detail.sku ?? ''}
                  onChange={(value) => onDraftChange?.('SKU', value)}
                  maxLength={200}
                  placeholder="请输入 SKU"
                  invalid={Boolean(skuError)}
                />
                {skuError && <span role="alert" className="mt-1 block text-xs text-[#a94a36]">{skuError}</span>}
              </>
            ) : (
              <ReadValue value={draft?.SKU ?? detail.sku} />
            )}
          </Field>
        )}
        <label className="block"><span className="mb-1.5 block text-sm font-medium text-text">生产要求</span><ClampedTextarea value={draft?.生产要求 ?? detail.productionRequirements ?? ''} readOnly={!canEditProductionRequirements} onChange={(value) => onDraftChange?.('生产要求', value)} placeholder="暂无生产要求" /></label>
        <QuoteDrivenSummary detail={detail} canEdit={editable} draft={draft} onDraftChange={onDraftChange} />
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="供应商">{canEdit && (detail.laborType === '涨价工费' || detail.canCompleteProductionSupplier)
            ? <EditValue
                value={draft?.修改供应商 ?? detail.modifiedSupplier ?? detail.supplierName ?? ''}
                onChange={(value) => onDraftChange?.('修改供应商', value)}
              />
            : <ReadValue value={detail.laborType === '涨价工费' ? (detail.modifiedSupplier || detail.supplierName) : detail.supplierName} />}</Field>
          <Field label="工费类型"><ReadValue value={detail.laborType} /></Field>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="规格">{canEdit ? <EditValue value={draft?.规格 ?? detail.specification ?? ''} onChange={(value) => onDraftChange?.('规格', value)} /> : <ReadValue value={detail.specification} />}</Field>
          <Field label="品质要求"><FieldSelect ariaLabel="品质要求" disabled={!canEdit} value={quality} options={qualityOptions} includeEmpty={false} onChange={(value) => onDraftChange?.('品质要求', value)} /></Field>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          {hasCastingWeight(material, style) && <Field label="倒模重量">{canEdit ? <EditValue value={castingWeightFieldValue(draft?.倒模重量 ?? detail.castingWeight)} onChange={(value) => onDraftChange?.('倒模重量', castingWeightFieldValue(value))} /> : <ReadValue value={castingWeightFieldValue(detail.castingWeight)} />}</Field>}
          <Field label="客户名称">{canEdit ? <EditValue value={draft?.客户名称 ?? detail.customerName ?? ''} onChange={(value) => onDraftChange?.('客户名称', value)} /> : <ReadValue value={detail.customerName} />}</Field>
          {detail.designDevUpload && <Field label="克重">{canEditGramWeight ? <EditValue value={draft?.克重 ?? detail.gramWeight ?? ''} onChange={(value) => onDraftChange?.('克重', value)} /> : <ReadValue value={draft?.克重 ?? detail.gramWeight} />}</Field>}
        </div>
        {(showSemiFinishedWeight || showSilverPrice || showGoldPrice) && <div className="grid gap-3 md:grid-cols-2">
          {showSemiFinishedWeight && <label className="block" title={SEMI_FINISHED_WEIGHT_HINT}>
            <span className="mb-1.5 flex items-center gap-1.5 text-sm font-medium text-text">半成品重量 <span title={SEMI_FINISHED_WEIGHT_HINT}><Info size={14} aria-label="半成品重量说明" className="text-brand" /></span></span>
            <input type="number" value={draft?.半成品重量 ?? detail.semiFinishedWeight ?? ''} readOnly title={SEMI_FINISHED_WEIGHT_HINT} className="h-10 w-full cursor-default rounded-md border border-border bg-surface-muted px-3 text-sm text-ink outline-none" />
          </label>}
          {showSilverPrice && <QuoteSilverPriceField
            value={draft?.银价 ?? detail.silverPrice ?? ''}
            source={silverSource}
            canEdit={editable}
            canManage={Boolean(canManageSilverPrice)}
            inputClass={inputClass}
            onChange={(value, source) => { onDraftChange?.('银价', value); onDraftChange?.('银价来源', source) }}
          />}
          {showGoldPrice && <Field label="足金金价">{canEdit ? <EditValue value={draft?.金价 ?? detail.goldPrice ?? ''} onChange={(value) => onDraftChange?.('金价', value)} /> : <ReadValue value={detail.goldPrice} />}</Field>}
        </div>}
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="下单数量">{canEdit ? <EditValue value={draft?.下单数量 ?? detail.quoteQuantity ?? detail.quantity ?? ''} onChange={(value) => onDraftChange?.('下单数量', value)} /> : <ReadValue value={detail.quoteQuantity ?? detail.quantity} />}</Field>
          <QuoteLinkField links={links} canEdit={editable} inputClass={inputClass} onChange={(next) => onDraftChange?.('链接', serializeQuoteLinks(next))} />
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4" role="group" aria-label="相关人员">
          <PersonField label="业务员" person={detail.salesperson} />
          <PersonField label="报价员" person={detail.quoter} />
          <PersonField label="跟单员" person={detail.follower} />
          <PersonField label="采购员" person={detail.purchaser} />
        </div>
      </div>
    </div>
  </div>
}
