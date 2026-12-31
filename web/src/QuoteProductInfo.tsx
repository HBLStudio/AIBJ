import { ArrowLeftRight, Save } from 'lucide-react'
import { useId } from 'react'
import { UiButton } from './UiButton'
import type { QuoteCalculation } from '../../shared/quote-calculation'
import { QuoteProductImagePane } from './QuoteProductImagePane'
import { hasCastingWeight } from '../../shared/casting-rules'
import { parseQuoteCastingWeight } from '../../shared/quote-casting-weight'
import { PersonBadge } from './PersonBadge'
import { QuotePricingInputs } from './QuotePricingInputs'
import { QuoteWorkflowActions } from './QuoteWorkflowActions'
import type { QuoteRow, QuoteSyncPreview } from './quoteTypes'
import { MATERIAL_OPTIONS, STYLE_OPTIONS } from './quoteImport'
import { ClampedTextarea } from './ClampedTextarea'
import { FieldSelect } from './FieldSelect'
import { QuoteSkuCatalogField } from './QuoteSkuCatalogField'
import { canPickKGoldPlainChainCatalog } from './quoteSkuCatalog'
import type { KGoldPlainChainSnapshot } from '../../shared/k-gold-plain-chain'
import { DetailSaveFeedback } from './DetailSaveFeedback'
import type { DetailSaveOutcome } from './useDetailSaveFeedback'

export type ProductDraft = { material: string; style: string; specification: string; qualityRequirement: string; castingWeight: string; customer: string; sku: string; description: string }

export function QuoteProductInfo({ quote, titleId, workflowRoles, workflowEnabled, canEditQuote, canSyncQuote, canEditProductFields, canEditMaterialStyle, canEditDescription, isSalesView, canConfigureReferenceTables, productImages, productImageIndex, productDraft, qualityOptions, globalCanSave, globalIsSaving, saveOutcome, autoSave, pricingRefreshKey, syncPricing, derivedSemiFinishedWeight, onOpenSyncCandidates, onSaveAll, onSaveRequested, onWorkflowCompleted, onSelectImage, onQuoteUpdated, onMaterialChange, onStyleChange, onProductDraftChange, onCastingWeightChange, onCatalogSelect, onCalculationChange, onCalculationFieldsChange, onPricingSaveStateChange }: { quote: QuoteRow; titleId: string; workflowRoles: string[]; workflowEnabled: boolean; canEditQuote: boolean; canSyncQuote: boolean; canEditProductFields: boolean; canEditMaterialStyle: boolean; canEditDescription: boolean; isSalesView: boolean; canConfigureReferenceTables: boolean; productImages: Array<{ url: string; name?: string; id?: string }>; productImageIndex: number; productDraft: ProductDraft; qualityOptions: readonly string[]; globalCanSave: boolean; globalIsSaving: boolean; saveOutcome: DetailSaveOutcome; autoSave: boolean; pricingRefreshKey: number; syncPricing?: QuoteSyncPreview['pricing']; derivedSemiFinishedWeight?: string; onOpenSyncCandidates: () => void; onSaveAll: () => Promise<boolean>; onSaveRequested: () => void; onWorkflowCompleted: () => void; onSelectImage: (index: number) => void; onQuoteUpdated: (quote: QuoteRow) => void; onMaterialChange: (value: string) => void; onStyleChange: (value: string) => void; onProductDraftChange: (field: Exclude<keyof ProductDraft, 'material' | 'style' | 'castingWeight'>, value: string) => void; onCastingWeightChange: (value: string) => void; onCatalogSelect: (snapshot: KGoldPlainChainSnapshot, material: string) => void; onCalculationChange: (calculation: QuoteCalculation) => void; onCalculationFieldsChange: (fields: Record<string, unknown>) => void; onPricingSaveStateChange: (state: { canSave: boolean; saving: boolean; save: () => Promise<boolean>; dirtyLabels?: string[] }) => void }) {
  const castingWeightHintId = useId()
  const castingWeightInvalid = Boolean(productDraft.castingWeight.trim()) && parseQuoteCastingWeight(productDraft.castingWeight) === null
  return <div id="quote-product-info" className="rounded-lg border border-border bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.035)]" style={{ scrollMarginTop: '88px' }}>
    <div className="sticky top-0 z-20 -mx-4 mb-3 flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle bg-white/95 px-4 py-3 backdrop-blur">
      <h2 className="shrink-0 text-sm font-semibold text-ink">产品信息</h2>
      <div data-workspace-action-bar className="flex flex-wrap items-center justify-end gap-2">
        {canEditQuote && <DetailSaveFeedback dirty={globalCanSave} saving={globalIsSaving} outcome={saveOutcome} autoSave={autoSave} />}
        {canEditQuote && <>{canSyncQuote && <UiButton aria-label="复用其他报价明细" title="复用其他报价明细" disabled={globalIsSaving} icon={ArrowLeftRight} onClick={onOpenSyncCandidates}>复用报价明细</UiButton>}<UiButton disabled={!globalCanSave || globalIsSaving} icon={Save} onClick={onSaveRequested}>{globalIsSaving ? '保存中...' : '保存'}</UiButton></>}
        <QuoteWorkflowActions scope={quote.recordScope} recordId={titleId} recordTitle={quote.item} status={quote.status} roles={workflowRoles} enabled={workflowEnabled} canEdit={quote.canEditForWorkflow ?? canEditQuote} canAccess={quote.canAccessForWorkflow ?? true} compact beforeAction={onSaveAll} onCompleted={onWorkflowCompleted} />
      </div>
    </div>
    <div className="grid gap-4 lg:grid-cols-2">
      <QuoteProductImagePane
        key={titleId}
        quoteId={titleId}
        recordId={quote.feishuRecordId}
        recordTitle={quote.item}
        images={productImages}
        cadImages={quote.cadImages}
        index={productImageIndex}
        canEdit={Boolean(quote.canEditImages)}
        canEditCadImages={Boolean(quote.canEditCadImages)}
        onSelect={onSelectImage}
        onUpdated={onQuoteUpdated}
      />
      <div className="space-y-3">
        <div>
          <label className="block"><span className="mb-1.5 block text-sm font-medium text-text">产品描述</span><ClampedTextarea value={productDraft.description} readOnly={!canEditDescription} placeholder={canEditDescription ? '填写产品描述' : '暂无产品描述'} onChange={(value) => onProductDraftChange('description', value)} /></label>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="block"><span className="mb-1.5 block text-sm font-medium text-text">材质</span><FieldSelect ariaLabel="材质" disabled={!canEditMaterialStyle} value={productDraft.material} options={MATERIAL_OPTIONS} onChange={onMaterialChange} /></label>
          <label className="block"><span className="mb-1.5 block text-sm font-medium text-text">款式</span><FieldSelect ariaLabel="款式" disabled={!canEditMaterialStyle} value={productDraft.style} options={STYLE_OPTIONS} onChange={onStyleChange} /></label>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="block"><span className="mb-1.5 block text-sm font-medium text-text">规格</span><input readOnly={!canEditProductFields} value={productDraft.specification} onChange={(event) => onProductDraftChange('specification', event.target.value)} className={`h-10 w-full rounded-md border border-border px-3 text-sm text-ink outline-none ${canEditProductFields ? 'bg-white focus:border-brand-soft focus:ring-2 focus:ring-brand-surface-hover' : 'bg-surface-muted'}`} /></label>
          <label className="block"><span className="mb-1.5 block text-sm font-medium text-text">品质要求</span><FieldSelect ariaLabel="品质要求" disabled={!canEditProductFields} value={productDraft.qualityRequirement} options={qualityOptions} includeEmpty={false} onChange={(value) => onProductDraftChange('qualityRequirement', value)} /></label>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          {hasCastingWeight(quote.material, quote.style) && <div>
            <label className="block"><span className="mb-1.5 block text-sm font-medium text-text">倒模重量</span><input type={castingWeightInvalid ? 'text' : 'number'} inputMode="decimal" min="0" step="any" aria-label="倒模重量" aria-invalid={castingWeightInvalid || undefined} aria-describedby={castingWeightInvalid ? castingWeightHintId : undefined} readOnly={!canEditProductFields} value={productDraft.castingWeight} onChange={(event) => onCastingWeightChange(event.target.value)} className={`h-10 w-full rounded-md border border-border px-3 text-sm text-ink outline-none ${canEditProductFields ? 'bg-white focus:border-brand-soft focus:ring-2 focus:ring-brand-surface-hover' : 'bg-surface-muted'}`} /></label>
            {castingWeightInvalid && <p id={castingWeightHintId} role="alert" className="mt-1.5 text-sm text-warning">倒模重量“{productDraft.castingWeight}”不是明确的非负数值，请确认后填写具体重量（克）；当前未按此文字计价。</p>}
          </div>}
          <label className="block"><span className="mb-1.5 block text-sm font-medium text-text">客户名称</span><input readOnly={!canEditProductFields} value={productDraft.customer} onChange={(event) => onProductDraftChange('customer', event.target.value)} className={`h-10 w-full rounded-md border border-border px-3 text-sm text-ink outline-none ${canEditProductFields ? 'bg-white focus:border-brand-soft focus:ring-2 focus:ring-brand-surface-hover' : 'bg-surface-muted'}`} /></label>
          <QuoteSkuCatalogField quoteId={titleId} value={productDraft.sku} canEdit={canEditProductFields} canPick={canPickKGoldPlainChainCatalog(canEditQuote, isSalesView, productDraft.material, productDraft.style)} canConfigure={canConfigureReferenceTables} onChange={(value) => onProductDraftChange('sku', value)} onSelectCatalog={onCatalogSelect} />
        </div>
        <QuotePricingInputs quoteId={titleId} refreshKey={pricingRefreshKey} isSalesView={isSalesView} syncPricing={syncPricing} derivedSemiFinishedWeight={derivedSemiFinishedWeight} previewMaterial={canEditMaterialStyle ? quote.material : undefined} previewStyle={canEditMaterialStyle ? quote.style : undefined} onCalculationChange={onCalculationChange} onCalculationFieldsChange={onCalculationFieldsChange} onSaveStateChange={onPricingSaveStateChange} />
        <div className={`grid gap-3 ${quote.quoter ? 'md:grid-cols-2' : ''}`}><label className="block"><span className="mb-1.5 block text-sm font-medium text-text">业务员</span>{quote.salesperson ? <PersonBadge person={{ name: quote.salesperson, unionId: quote.salespersonUnionId, avatarUrl: quote.salespersonAvatarUrl }} /> : <span className="text-sm text-muted">未分配</span>}</label>{quote.quoter && <label className="block"><span className="mb-1.5 block text-sm font-medium text-text">报价员</span><PersonBadge person={{ name: quote.quoter, unionId: quote.quoterUnionId, avatarUrl: quote.quoterAvatarUrl }} /></label>}</div>
      </div>
    </div>
  </div>
}
