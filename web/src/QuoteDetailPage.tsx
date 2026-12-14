import { DetailErrorNotifications, DetailLoadRetry, useDetailErrorNotification } from './DetailErrorNotifications'
import { UnsavedChangesDialog } from './UnsavedChangesDialog'
import { LoadingStatus } from './LoadingStatus'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { looksLikeLocalUuid } from '../../shared/job-labels'
import { kGoldPlainChainQuoteFields, type KGoldPlainChainSnapshot } from '../../shared/k-gold-plain-chain'
import type { QuoteCalculation } from '../../shared/quote-calculation'
import { isQuoteSyncMaterial, quoteSyncCandidatesDescription } from '../../shared/quote-sync'
import { quoteIsUrgent } from '../../shared/quote-urgent'
import { requestJson, requestJsonWithIdempotency } from './apiClient'
import { imagesForPreview } from './detailImageSet'
import { detailPublicRecordId, quoteDetailPath, useResolveFeishuRecordId } from './detailRecordId'
import type { BitableRecordReference } from './detailRecordId'
import { useDetailSaveShortcut } from './detailSaveShortcut'
import { readableApiError } from './errorMessages'
import { runMutationWithReadReconciliation } from './mutationReconcile'
import { useOperationCenter, useOperationNotify } from './OperationCenter'
import { useAutoSaveDetailEdits } from './operationSettings'
import { castingWeightFieldValue, DEFAULT_QUALITY_REQUIREMENT, parseRecognition, qualityRequirementValue, QUALITY_OPTIONS } from './quote-detail-format'
import type { DetailRow } from './quote-detail-model'
import { quoteAutoSaveKey, useQuoteAutoSave } from './quoteAutoSave'
import { QuoteCommentPanel } from './QuoteCommentPanel'
import { getQuoteDetailId } from './quoteDetailRoute'
import { saveQuoteDetailChanges, type QuoteDetailSaveState } from './quoteDetailSave'
import { QuoteDetailSections } from './QuoteDetailSections'
import { QuoteProductInfo, type ProductDraft } from './QuoteProductInfo'
import { isKGoldPlainChainPickerEligible } from './quoteSkuCatalog'
import { QuoteSyncSourceModal, type QuoteSyncSourceType } from './QuoteSyncSourceModal'
import type { QuoteRow, QuoteSyncPreview } from './quoteTypes'
import { isQuoterQuoteView, isSalesQuoteView } from './sales-quote-view'
import { useQuoteDetailLoad } from './useQuoteDetailLoad'
import { useUnsavedChangesWarning } from './useUnsavedChangesWarning'
import { quoteUnsavedLabels } from './quoteUnsavedLabels'
import { useDetailSaveFeedback } from './useDetailSaveFeedback'
import { isDetailUnavailableError } from './workspaceReturnPath'
import { useAuthorizedRecordScope, withWorkspaceRecordScope } from './workspaceRecordScope'

export { getQuoteDetailId }



function readableError(reason: unknown, fallback: string) {
  return readableApiError(reason, fallback)
}

export function QuoteDetailPage({ recordId, embedded = false, onRecordIdChange, onSystemIdChange, onBitableRecordChange, onLegacyQuoteChange, onUrgentChange, onSkuChange, onDirtyChange, canConfigureReferenceTables, workflowRoles = [], workflowEnabled = false, canEditDescription = false }: { recordId?: string; embedded?: boolean; onRecordIdChange?: (recordId: string | null) => void; onSystemIdChange?: (systemId: string | null) => void; onBitableRecordChange?: (record: BitableRecordReference | null) => void; onLegacyQuoteChange?: (legacy: { id: string; url: string } | null) => void; onUrgentChange?: (urgent: boolean) => void; onSkuChange?: (sku: string | null) => void; onDirtyChange?: (dirty: boolean) => void; canConfigureReferenceTables: boolean; workflowRoles?: string[]; workflowEnabled?: boolean; canEditDescription?: boolean }) {
  const location = useLocation()
  const navigate = useNavigate()
  const startOperation = useOperationCenter()
  const notify = useOperationNotify()
  const notifyRef = useRef(notify)
  notifyRef.current = notify
  const autoSaveDetailEdits = useAutoSaveDetailEdits()
  const quoteId = recordId ?? getQuoteDetailId(location.pathname)
  const [reloadTick, setReloadTick] = useState(0)
  const saveFeedback = useDetailSaveFeedback(quoteId)
  const markRecognitionViewed = !embedded && Boolean((location.state as { markRecognitionViewed?: boolean } | null)?.markRecognitionViewed)
  const [selectedProductImageIndex, setSelectedProductImageIndex] = useState(0)
  const [productDraft, setProductDraft] = useState<ProductDraft>({ material: '', style: '', specification: '', qualityRequirement: DEFAULT_QUALITY_REQUIREMENT, castingWeight: '', customer: '', sku: '', description: '' })
  const [calculationFieldOverrides, setCalculationFieldOverrides] = useState<Record<string, unknown>>({})
  const [detailSave, setDetailSave] = useState<QuoteDetailSaveState | null>(null)
  const [pricingSave, setPricingSave] = useState<QuoteDetailSaveState | null>(null)
  const [globalSaving, setGlobalSaving] = useState(false)
  const [pricingRefreshKey, setPricingRefreshKey] = useState(0)
  const [operationRecordsRefreshKey, setOperationRecordsRefreshKey] = useState(0)
  const [syncCandidatesOpen, setSyncCandidatesOpen] = useState(false)
  const [syncPreview, setSyncPreview] = useState<QuoteSyncPreview | null>(null)
  const [syncDraftId, setSyncDraftId] = useState<string | null>(null)
  const [catalogPick, setCatalogPick] = useState<KGoldPlainChainSnapshot | null>(null)
  const saveAllRef = useRef<() => Promise<boolean>>(() => Promise.resolve(true))

  const { quote, setQuote, loading, error, persistedMaterialStyle, setPersistedMaterialStyle } = useQuoteDetailLoad({
    quoteId, markRecognitionViewed, embedded, reloadTick, onRecordIdChange, onLegacyQuoteChange, onUrgentChange,
    resetDraft: () => { setCatalogPick(null); setCalculationFieldOverrides({}) },
  })
  const recordScope = useAuthorizedRecordScope(quote, '/quotes', !embedded)

  useResolveFeishuRecordId({
    enabled: Boolean(!embedded && quoteId && looksLikeLocalUuid(quoteId) && quote && !quote.businessId && !quote.feishuRecordId),
    routeId: quoteId,
    fetcher: async (id) => { const record = await requestJson<QuoteRow>(`/api/quotes/${encodeURIComponent(id)}`); return detailPublicRecordId(record.businessId, record.feishuRecordId) },
    onResolved: (id) => navigate(withWorkspaceRecordScope(quoteDetailPath(id), recordScope), { replace: true, state: location.state }),
  })

  useEffect(() => {
    onSkuChange?.(quote?.sku?.trim() || null)
  }, [quote?.sku, onSkuChange])

  useEffect(() => {
    setSelectedProductImageIndex(0)
  }, [quote?.localId, quote?.feishuRecordId])

  const recognition = useMemo(() => parseRecognition(quote?.recognitionResult), [quote?.recognitionResult])
  const titleId = quote?.businessId ?? quote?.feishuRecordId ?? quote?.localId ?? quoteId ?? '—'
  useEffect(() => {
    onSystemIdChange?.(quote?.businessId?.trim() || quote?.localId?.trim() || null)
    const id = quote?.feishuRecordId?.trim() ?? ''
    onBitableRecordChange?.(id ? { id, url: quote?.bitableRecordUrl?.trim() || null } : null)
    return () => { onSystemIdChange?.(null); onBitableRecordChange?.(null) }
  }, [onBitableRecordChange, onSystemIdChange, quote?.businessId, quote?.bitableRecordUrl, quote?.feishuRecordId, quote?.localId])
  const productImages = imagesForPreview(quote?.images, quote?.image, '产品图片')
  const productImageIndex = Math.min(selectedProductImageIndex, Math.max(productImages.length - 1, 0))
  const canEditQuote = Boolean(quote?.canEdit)
  const isSalesView = isSalesQuoteView(workflowRoles) && !quote?.hasWorkspaceEditor
  const canSyncQuote = (quote?.canEditForWorkflow ?? canEditQuote) && (workflowRoles.includes('super_admin') || workflowRoles.includes('quoter')) && isQuoteSyncMaterial(quote?.material)
  const canMarkQuoterComment = isQuoterQuoteView(workflowRoles)
  const canEditCurrentDescription = (canEditDescription || Boolean(quote?.hasWorkspaceEditor)) && canEditQuote
  const canEditProductFields = canEditQuote
  const canEditMaterialStyle = canEditQuote
  const handleDetailSaveStateChange = useCallback((state: QuoteDetailSaveState) => setDetailSave(state), [])
  const handlePricingSaveStateChange = useCallback((state: QuoteDetailSaveState) => setPricingSave(state), [])
  const handleCalculationChange = useCallback((next: QuoteCalculation) => {
    setQuote((current) => current ? { ...current, amount: `¥ ${next.result.toFixed(2)}`, calculation: next } : current)
  }, [setQuote])
  const handleCalculationFieldsChange = useCallback((fields: Record<string, unknown>) => {
    setCalculationFieldOverrides((current) => ({ ...current, ...fields }))
  }, [])
  const handleProductDraftChange = useCallback((field: Exclude<keyof ProductDraft, 'material' | 'style' | 'castingWeight'>, value: string) => {
    setProductDraft((current) => ({ ...current, [field]: value }))
    if (field === 'specification') setCalculationFieldOverrides((current) => ({ ...current, 规格: value }))
  }, [])
  const handleMaterialChange = useCallback((material: string) => {
    setProductDraft((current) => ({ ...current, material }))
    setQuote((current) => current ? { ...current, material } : current)
  }, [setQuote])
  const handleStyleChange = useCallback((style: string) => {
    setProductDraft((current) => ({ ...current, style }))
    setQuote((current) => current ? { ...current, style } : current)
  }, [setQuote])
  useEffect(() => {
    if (isKGoldPlainChainPickerEligible(productDraft.material, productDraft.style)) return
    setCatalogPick((current) => current ? null : current)
    setCalculationFieldOverrides((current) => {
      if (current.上架款K金素链 == null && current.跳过确认工费 == null && current.触发识别 == null) return current
      const next = { ...current }
      delete next.上架款K金素链
      delete next.跳过确认工费
      delete next.触发识别
      return next
    })
  }, [productDraft.material, productDraft.style])
  const handleCastingWeightChange = useCallback((castingWeight: string) => {
    setProductDraft((current) => ({ ...current, castingWeight }))
    setCalculationFieldOverrides((current) => ({ ...current, 倒模重量: castingWeight }))
  }, [])
  const handleCatalogSelect = useCallback((snapshot: KGoldPlainChainSnapshot, material: string) => {
    const catalogFields = kGoldPlainChainQuoteFields(snapshot)
    const castingWeight = String(catalogFields.倒模重量 ?? '')
    setCatalogPick(snapshot)
    setProductDraft((current) => ({
      ...current,
      sku: snapshot.sku,
      castingWeight: castingWeight || current.castingWeight,
      ...(material ? { material } : {}),
    }))
    if (material) setQuote((current) => current ? { ...current, material } : current)
    setCalculationFieldOverrides((current) => ({
      ...current,
      ...catalogFields,
      ...(castingWeight ? { 倒模重量: castingWeight } : {}),
    }))
  }, [setQuote])

  const saveProductFields = async (fields: Record<string, string>) => {
    if (!quoteId || !canEditProductFields) throw new Error('保存报价字段失败')
    const payload = await runMutationWithReadReconciliation(
      () => requestJson<QuoteRow>(`/api/quotes/${encodeURIComponent(quoteId)}`, {
        method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(fields),
      }),
      () => requestJson<QuoteRow>(`/api/quotes/${encodeURIComponent(quoteId)}`),
      (current) => Object.entries(fields).every(([key, value]) => {
        if (key === 'kGoldPlainChainBusinessId') return true
        if (key === 'customer' || key === 'sku' || key === 'material' || key === 'style' || key === 'description') return current[key] === value
        if (key === 'castingWeight' && current.castingWeight !== undefined) return castingWeightFieldValue(current.castingWeight) === value
        if (key === 'specification' && current.specification !== undefined) return current.specification === value
        if (key === 'qualityRequirement' && current.qualityRequirement !== undefined) return qualityRequirementValue(current.qualityRequirement) === value
        const recognition = parseRecognition(current.recognitionResult)
        const normalized = key === 'specification' ? recognition.spec : key === 'qualityRequirement' ? recognition.qualityRequirement : recognition.castingWeight
        return normalized === value || (value === '' && normalized === '—')
      }),
    )
    setQuote((current) => current
      ? { ...payload, images: current.images, image: current.image }
      : payload)
    setPersistedMaterialStyle({ material: payload.material ?? '', style: payload.style ?? '' })
  }

  const openSyncCandidates = () => {
    if (!titleId || !canSyncQuote) return
    setSyncCandidatesOpen(true)
  }

  const createSyncDraft = async (sourceRecordId: string, sourceType: QuoteSyncSourceType) => {
    const preview = await requestJsonWithIdempotency<QuoteSyncPreview>(withWorkspaceRecordScope(`/api/quotes/${encodeURIComponent(titleId)}/sync-drafts`, recordScope), {
      method: 'POST', headers: { 'content-type': 'application/json', 'Idempotency-Key': globalThis.crypto.randomUUID() }, body: JSON.stringify({ sourceRecordId, sourceType }),
    })
    setSyncPreview(preview)
    setSyncDraftId(preview.draftId)
    const castingWeight = castingWeightFieldValue(preview.product.castingWeight)
    setProductDraft((current) => ({ ...current, castingWeight }))
    setCalculationFieldOverrides((current) => ({ ...current, 倒模重量: castingWeight }))
    notify('success', '已载入倒模重量、报价明细和备注，请点击保存后写入报价')
  }

  useEffect(() => {
    const nextDraft: ProductDraft = {
      material: quote?.material ?? '',
      style: quote?.style ?? '',
      specification: quote?.specification ?? (recognition.spec === '—' ? '' : recognition.spec),
      qualityRequirement: quote?.qualityRequirement === undefined ? recognition.qualityRequirement : qualityRequirementValue(quote.qualityRequirement),
      castingWeight: castingWeightFieldValue(quote?.castingWeight ?? recognition.castingWeight),
      customer: quote?.customer === '未填写' ? '' : quote?.customer ?? '',
      sku: quote?.sku ?? '',
      description: quote?.description ?? '',
    }
    setProductDraft((current) => (
      current.material === nextDraft.material
      && current.style === nextDraft.style
      && current.specification === nextDraft.specification
      && current.qualityRequirement === nextDraft.qualityRequirement
      && current.castingWeight === nextDraft.castingWeight
      && current.customer === nextDraft.customer
      && current.sku === nextDraft.sku
      && current.description === nextDraft.description
        ? current
        : nextDraft
    ))
    setCalculationFieldOverrides((current) => {
      const castingWeight = castingWeightFieldValue(quote?.castingWeight ?? recognition.castingWeight)
      const specification = quote?.specification ?? (recognition.spec === '—' ? '' : recognition.spec)
      if (current.倒模重量 === castingWeight && current.规格 === specification) return current
      return { ...current, 倒模重量: castingWeight, 规格: specification }
    })
  // Overlay material/style must not reset unsaved spec/quality/castingWeight.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- quote.material/style are local overlays until save
  }, [quote?.localId, quote?.feishuRecordId, quote?.customer, quote?.sku, quote?.castingWeight, quote?.specification, quote?.qualityRequirement, recognition.castingWeight, recognition.qualityRequirement, recognition.spec])

  const productFields = {
    material: persistedMaterialStyle.material,
    style: persistedMaterialStyle.style,
    specification: quote?.specification ?? (recognition.spec === '—' ? '' : recognition.spec),
    qualityRequirement: quote?.qualityRequirement === undefined ? recognition.qualityRequirement : qualityRequirementValue(quote.qualityRequirement),
    castingWeight: castingWeightFieldValue(quote?.castingWeight ?? recognition.castingWeight),
    customer: quote?.customer === '未填写' ? '' : quote?.customer ?? '',
    sku: quote?.sku ?? '',
    description: quote?.description ?? '',
  }
  const changedProductFields = Object.fromEntries(Object.entries(productDraft).filter(([key, value]) => {
    if (key === 'description' && !canEditCurrentDescription) return false
    return value !== productFields[key as keyof ProductDraft]
  })) as Record<string, string>
  const productDirty = canEditProductFields && Object.keys(changedProductFields).length > 0
  const catalogDirty = canEditProductFields && Boolean(catalogPick)
  const globalCanSave = canEditQuote && (Boolean(syncDraftId) || productDirty || catalogDirty || Boolean(detailSave?.canSave) || Boolean(pricingSave?.canSave))
  const globalIsSaving = globalSaving || Boolean(detailSave?.saving) || Boolean(pricingSave?.saving)
  const unsavedDetails = quoteUnsavedLabels({
    productFields: productDirty ? Object.keys(changedProductFields) : [],
    catalogSelection: catalogDirty,
    pricingFields: pricingSave?.canSave ? pricingSave.dirtyLabels : [],
    detailGroups: detailSave?.canSave ? detailSave.dirtyLabels : [],
    syncDraft: Boolean(syncDraftId),
  })
  const saveAll = () => globalSaving ? Promise.resolve(false) : saveFeedback.track(() => saveQuoteDetailChanges({
    scope: recordScope,
    globalSaving,
    globalCanSave,
    setGlobalSaving,
    productDirty,
    catalogDirty,
    changedProductFields,
    catalogPick,
    syncDraftId,
    titleId,
    setSyncDraftId,
    setSyncPreview,
    setPricingRefreshKey,
    setQuote,
    setPersistedMaterialStyle,
    productDraft,
    pricingSave,
    detailSave,
    saveProductFields,
    setCatalogPick,
    setOperationRecordsRefreshKey,
  }))
  saveAllRef.current = saveAll
  const saveAllForWorkflow = useCallback(() => saveAllRef.current(), [])

  const requestSaveAll = () => {
    startOperation({ label: '保存报价', recordId: quote?.feishuRecordId ?? null, recordTitle: quote?.item || null, successMessage: '报价保存成功', stages: [{ id: 'submit', label: '提交请求' }, { id: 'save', label: '保存报价' }, { id: 'refresh', label: '刷新详情' }], execute: async ({ setStage }) => {
      setStage('save')
      const saved = await saveAll()
      if (!saved) throw new Error('报价保存失败，请检查后重试')
      setStage('refresh')
      return quote?.feishuRecordId ?? null
    }})
  }
  useDetailSaveShortcut({
    canInvoke: globalCanSave && !globalIsSaving,
    onSave: requestSaveAll,
  })
  const quoteDirty = globalCanSave && !globalIsSaving
  useEffect(() => { onDirtyChange?.(quoteDirty) }, [quoteDirty, onDirtyChange])
  const leaveWarning = useUnsavedChangesWarning(quoteDirty)
  useDetailErrorNotification(error, '报价详情加载失败', !embedded)
  const emptyAutoSaveDescription = Boolean(changedProductFields.description !== undefined && !changedProductFields.description.trim())
  useQuoteAutoSave({
    enabled: autoSaveDetailEdits,
    canSave: globalCanSave,
    saving: globalIsSaving,
    hasSyncDraft: Boolean(syncDraftId),
    emptyDescription: emptyAutoSaveDescription,
    saveKey: quoteAutoSaveKey({
      productDraft,
      catalogBusinessId: catalogPick?.businessId ?? null,
      detailCanSave: Boolean(detailSave?.canSave),
      detailChangeSeq: detailSave?.changeSeq ?? 0,
      pricingCanSave: Boolean(pricingSave?.canSave),
      pricingChangeSeq: pricingSave?.changeSeq ?? 0,
    }),
    save: saveAll,
    onError: (reason) => {
      notifyRef.current('failure', readableError(reason, '自动保存失败'))
    },
  })

  return (
    <DetailErrorNotifications><section data-detail-page className="flex h-full min-h-0 flex-1 flex-col items-stretch gap-4 overflow-y-auto xl:flex-row xl:overflow-hidden">
      <div data-detail-scroll className="min-w-0 space-y-4 overflow-visible xl:min-h-0 xl:flex-1 xl:overflow-y-auto">
        {loading && <div className="rounded-lg border border-border bg-white px-4 py-10 text-center text-sm text-muted"><LoadingStatus>正在加载报价详情...</LoadingStatus></div>}
        {!loading && error && <DetailLoadRetry message={embedded ? error : undefined} onRetry={embedded ? () => setReloadTick((value) => value + 1) : undefined} />}

        {!loading && quote && (
          <>
            {quote.pricingWeightMismatch && <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              当前倒模重量为 {quote.pricingWeightMismatch.current}g，上次保存的计价使用 {quote.pricingWeightMismatch.priced}g。下方公式按当前资料预览，需由有权限的人员核对并保存后更新报价金额。
            </div>}
            <QuoteProductInfo
              quote={quote}
              titleId={titleId}
              workflowRoles={workflowRoles}
              workflowEnabled={workflowEnabled}
              canEditQuote={canEditQuote}
              canSyncQuote={canSyncQuote}
              canEditProductFields={canEditProductFields}
              canEditMaterialStyle={canEditMaterialStyle}
              canEditDescription={canEditCurrentDescription}
              isSalesView={isSalesView}
              canConfigureReferenceTables={canConfigureReferenceTables}
              productImages={productImages}
              productImageIndex={productImageIndex}
              productDraft={productDraft}
              qualityOptions={QUALITY_OPTIONS}
              globalCanSave={globalCanSave}
              globalIsSaving={globalIsSaving}
              saveOutcome={saveFeedback.outcome}
              autoSave={autoSaveDetailEdits}
              pricingRefreshKey={pricingRefreshKey}
              derivedSemiFinishedWeight={quote.calculation && quote.calculation.inputs.fields.半成品重量 != null ? String(quote.calculation.inputs.fields.半成品重量) : undefined}
              onOpenSyncCandidates={openSyncCandidates}
              onSaveAll={saveAllForWorkflow}
              onSaveRequested={requestSaveAll}
              onWorkflowCompleted={() => {
                void requestJson<QuoteRow>(`/api/quotes/${encodeURIComponent(titleId)}`).then((next) => {
                  setQuote(next)
                  setPersistedMaterialStyle({ material: next.material ?? '', style: next.style ?? '' })
                  onUrgentChange?.(quoteIsUrgent(next.status, next.urgentAt))
                }).catch((reason) => {
                  if (isDetailUnavailableError(reason)) setReloadTick((current) => current + 1)
                })
                setPricingRefreshKey((current) => current + 1)
                setOperationRecordsRefreshKey((current) => current + 1)
              }}
              onSelectImage={setSelectedProductImageIndex}
              onQuoteUpdated={(next) => {
                setQuote(next)
                setPersistedMaterialStyle({ material: next.material ?? '', style: next.style ?? '' })
                onUrgentChange?.(quoteIsUrgent(next.status, next.urgentAt))
                setOperationRecordsRefreshKey((current) => current + 1)
              }}
              onMaterialChange={handleMaterialChange}
              onStyleChange={handleStyleChange}
              onProductDraftChange={handleProductDraftChange}
              onCastingWeightChange={handleCastingWeightChange}
              onCatalogSelect={handleCatalogSelect}
              onCalculationChange={handleCalculationChange}
              onCalculationFieldsChange={handleCalculationFieldsChange}
              onPricingSaveStateChange={handlePricingSaveStateChange}
            />

            <QuoteDetailSections
              quote={quote}
              quoteId={titleId}
              isSalesView={isSalesView}
              canEdit={canEditQuote}
              canConfigureReferenceTables={canConfigureReferenceTables}
              calculationFieldOverrides={calculationFieldOverrides}
              syncRows={syncPreview?.rows as DetailRow[] | undefined}
              operationRecordsRefreshKey={operationRecordsRefreshKey}
              onSaveStateChange={handleDetailSaveStateChange}
              onCalculationChange={handleCalculationChange}
            />

            {syncCandidatesOpen && titleId && canSyncQuote && <QuoteSyncSourceModal scope={recordScope} quoteId={titleId} description={quoteSyncCandidatesDescription(quote?.material)} onSelect={createSyncDraft} onClose={() => setSyncCandidatesOpen(false)} />}
          </>
        )}
      </div>

      {quote && quoteId ? <QuoteCommentPanel recordId={quoteId} canEdit={quote.canAccessForWorkflow ?? true} canMarkQuoterComment={canMarkQuoterComment} refreshKey={operationRecordsRefreshKey} /> : null}
      {leaveWarning && <UnsavedChangesDialog warning={leaveWarning} details={unsavedDetails} />}
    </section></DetailErrorNotifications>
  )
}
