import { DetailErrorNotifications, DetailLoadRetry, useDetailErrorNotification } from './DetailErrorNotifications'
import { UnsavedChangesDialog } from './UnsavedChangesDialog'
import { useDetailSaveFeedback } from './useDetailSaveFeedback'
import { LoadingStatus } from './LoadingStatus'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { hasLaborQuoterPowers, laborActionAllowed, laborCanLinkRelatedQuote, laborCanMarkQuoterNotes, laborIsUrgent, laborEditAllowed, laborRequirementsEditAllowed, laborWithinJobScope } from '../../shared/labor-actions'
import type { QuoteCalculation } from '../../shared/quote-calculation'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { LaborDetailProductInfo } from './LaborDetailProductInfo'
import { LaborFeeConfirmationSection } from './LaborFeeConfirmationSection'
import { getLaborDetailId } from './laborDetailRoute'
import { LaborDetailToolbar } from './LaborDetailToolbar'
import { useOperationCenter, useOperationNotify } from './OperationCenter'
import { LABOR_CLIENT_SAVE_FIELDS, laborActionLabels, laborCalculationFieldOverrides, laborDraftChanges, laborDraftFromDetail } from './laborDetailDraft'
import { useLaborDetailSync } from './useLaborDetailSync'
import { firstLaborImageTab, laborImagesFor } from './laborImageTabs'
import type { LaborDetail, LaborImageTab } from './laborTypes'
import { laborRecordKey } from './laborTypes'
import { QuoteCommentPanel } from './QuoteCommentPanel'
import { QuoteDetailRows } from './QuoteDetailRows'
import { QuoteOperationRecords } from './QuoteOperationRecords'
import { laborLinkQuoteModalProps, laborSyncCandidatesModalProps, QuoteSyncCandidatesModal } from './QuoteSyncCandidatesModal'
import { DETAIL_UNAVAILABLE_MESSAGE, isDetailUnavailableError, workspaceListReturnPath } from './workspaceReturnPath'
import { advanceToNextWorkflowRecord } from './workflowNext'
import { useAuthorizedRecordScope, withWorkspaceRecordScope } from './workspaceRecordScope'
import { detailPublicRecordId, laborDetailPath, shouldCanonicalizeDetailId, useResolveFeishuRecordId, type BitableRecordReference } from './detailRecordId'
import { looksLikeLocalUuid } from '../../shared/job-labels'
import { useDetailSaveShortcut } from './detailSaveShortcut'
import { useUnsavedChangesWarning } from './useUnsavedChangesWarning'
import { useAutoSaveDetailEdits } from './operationSettings'
import { laborAutoSaveFieldsDirty, useDetailAutoSave } from './quoteAutoSave'

export function LaborDetailPage({ onRecordIdChange, onSystemIdChange, onBitableRecordChange, onLocalLaborIdChange, onLegacyLaborChange, onSkuChange, onRelatedQuoteChange, onRelatedQuoteLinkChange, onUrgentChange, canEdit = false, roleCodes = [], currentUnionId = null }: { onRecordIdChange?: (recordId: string | null) => void; onSystemIdChange?: (systemId: string | null) => void; onBitableRecordChange?: (record: BitableRecordReference | null) => void; onLocalLaborIdChange?: (recordId: string | null) => void; onLegacyLaborChange?: (legacy: { id: string; url: string } | null) => void; onSkuChange?: (sku: string | null) => void; onRelatedQuoteChange?: (quoteId: string | null) => void; onRelatedQuoteLinkChange?: (canLink: boolean, open?: () => void) => void; onUrgentChange?: (urgent: boolean) => void; canEdit?: boolean; roleCodes?: string[]; currentUnionId?: string | null }) {
  const location = useLocation()
  const locationStateRef = useRef(location.state)
  locationStateRef.current = location.state
  const navigate = useNavigate()
  const startOperation = useOperationCenter()
  const notify = useOperationNotify()
  const notifyRef = useRef(notify)
  notifyRef.current = notify
  const autoSaveDetailEdits = useAutoSaveDetailEdits()
  const laborId = getLaborDetailId(location.pathname)
  const saveFeedback = useDetailSaveFeedback(laborId)
  const [detail, setDetail] = useState<LaborDetail | null>(null)
  const recordScope = useAuthorizedRecordScope(detail, '/labor-fee')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [imageTab, setImageTab] = useState<LaborImageTab>('product')
  const [selectedImageIndex, setSelectedImageIndex] = useState(0)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const originalDraft = useRef<Record<string, string>>({})
  const [detailSave, setDetailSave] = useState<{ canSave: boolean; saving: boolean; save: () => Promise<boolean>; changeSeq?: number } | null>(null)
  const [laborSaving, setLaborSaving] = useState(false)
  const [operationRecordsRefreshKey, setOperationRecordsRefreshKey] = useState(0)
  const [calculation, setCalculation] = useState<QuoteCalculation | null>(null)
  const [syncCandidatesOpen, setSyncCandidatesOpen] = useState(false)
  const [linkQuoteOpen, setLinkQuoteOpen] = useState(false)
  const { rows: syncRows, sourceRecordId: syncSourceRecordId, loadPreview: loadSyncPreview, reset: resetSync } = useLaborDetailSync(setDraft)
  const [explicitEditMode, setExplicitEditMode] = useState(false)

  useEffect(() => {
    if (!laborId) {
      notifyRef.current('info', DETAIL_UNAVAILABLE_MESSAGE)
      navigate(workspaceListReturnPath(locationStateRef.current, '/labor-fee'), { replace: true })
      return
    }
    let cancelled = false
    let leavePage = false
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    setDetail(null)
    onRecordIdChange?.(null)
    onLocalLaborIdChange?.(null)
    onLegacyLaborChange?.(null)
    onSkuChange?.(null)
    onRelatedQuoteChange?.(null)
    onUrgentChange?.(false)
    requestJson<LaborDetail>(`/api/labor-fee-confirmations/${encodeURIComponent(laborId)}`, { signal: controller.signal })
      .then((next) => {
        if (cancelled) return
        setDetail({
          ...next,
          productImages: next.productImages ?? [],
          packagingImages: next.packagingImages ?? [],
          logoImages: next.logoImages ?? [],
          cadImages: next.cadImages ?? [],
        })
        setImageTab(firstLaborImageTab(next))
        const nextDraft = laborDraftFromDetail(next)
        setDraft(nextDraft)
        originalDraft.current = nextDraft
        resetSync()
        setExplicitEditMode(false)
        setSyncCandidatesOpen(false)
        setLinkQuoteOpen(false)
        setSelectedImageIndex(0)
        onRecordIdChange?.(detailPublicRecordId(next.businessId, next.feishuRecordId, next.id))
        onSystemIdChange?.(next.businessId?.trim() || next.id?.trim() || null)
        const feishuRecordId = next.feishuRecordId?.trim() ?? ''
        onBitableRecordChange?.(feishuRecordId ? { id: feishuRecordId, url: next.bitableRecordUrl?.trim() || null } : null)
        onLocalLaborIdChange?.(next.id)
        onLegacyLaborChange?.(next.legacyLaborId ? { id: next.legacyLaborId, url: next.legacyLaborUrl ?? '' } : null)
        onUrgentChange?.(laborIsUrgent(next.laborStatus, next.urgentAt))
        if (shouldCanonicalizeDetailId(laborId, next.businessId ?? next.feishuRecordId)) {
          navigate(withWorkspaceRecordScope(laborDetailPath((next.businessId ?? next.feishuRecordId)!), next.recordScope), { replace: true, state: locationStateRef.current })
          return
        }
        onSkuChange?.(next.sku || null)
        onRelatedQuoteChange?.(next.relatedQuoteBusinessId || next.relatedQuoteId || null)
        setError(null)
      })
      .catch((reason) => {
        if (cancelled) return
        if (isDetailUnavailableError(reason)) {
          leavePage = true
          notifyRef.current('info', DETAIL_UNAVAILABLE_MESSAGE)
          navigate(workspaceListReturnPath(locationStateRef.current, '/labor-fee'), { replace: true })
          return
        }
        setError(readableApiError(reason, '无法连接工费审核服务'))
        setDetail(null)
      })
      .finally(() => {
        if (!cancelled && !leavePage) setLoading(false)
      })
    return () => {
      cancelled = true
      controller.abort()
      onRecordIdChange?.(null)
      onSystemIdChange?.(null)
      onBitableRecordChange?.(null)
      onLocalLaborIdChange?.(null)
      onLegacyLaborChange?.(null)
      onSkuChange?.(null)
      onRelatedQuoteChange?.(null)
      onUrgentChange?.(false)
    }
  }, [laborId, navigate, onBitableRecordChange, onLegacyLaborChange, onLocalLaborIdChange, onRecordIdChange, onRelatedQuoteChange, onSkuChange, onSystemIdChange, onUrgentChange, resetSync])

  useResolveFeishuRecordId({
    enabled: Boolean(laborId && looksLikeLocalUuid(laborId) && detail && !detail.businessId && !detail.feishuRecordId),
    routeId: laborId,
    fetcher: async (id) => { const record = await requestJson<LaborDetail>(`/api/labor-fee-confirmations/${encodeURIComponent(id)}`); return detailPublicRecordId(record.businessId, record.feishuRecordId) },
    onResolved: (id) => navigate(withWorkspaceRecordScope(laborDetailPath(id), recordScope), { replace: true, state: location.state }),
  })

  const applyDraftToDetail = (currentDraft: Record<string, string>) => {
    setDetail((current) => current ? { ...current, sku: currentDraft.SKU || current.sku, quantity: currentDraft.下单数量 ?? current.quantity, productionRequirements: currentDraft.生产要求 ?? current.productionRequirements, specification: currentDraft.规格 || current.specification, qualityRequirement: currentDraft.品质要求 || current.qualityRequirement, customerName: currentDraft.客户名称 || current.customerName, quoteQuantity: currentDraft.下单数量 ?? current.quoteQuantity, castingWeight: currentDraft.倒模重量 ?? current.castingWeight, gramWeight: currentDraft.克重 ?? current.gramWeight, semiFinishedWeight: currentDraft.半成品重量 || current.semiFinishedWeight, silverPrice: currentDraft.银价 || current.silverPrice, goldPrice: currentDraft.金价 || current.goldPrice, quoteLink: currentDraft.链接 || current.quoteLink, quoteInfo: currentDraft.报价信息 || current.quoteInfo, finalPrice: currentDraft.最终价格, finalPlateFee: currentDraft.最终版费, expectedWarehouseTime: currentDraft.预计到仓库时间 || current.expectedWarehouseTime, followerNote: currentDraft.跟单备注 || current.followerNote, businessNote: currentDraft.业务备注 || current.businessNote, supplierName: (current.laborType === '涨价工费' ? (currentDraft.修改供应商 || currentDraft.供应商) : currentDraft.供应商) || current.supplierName, modifiedSupplier: currentDraft.修改供应商 ?? current.modifiedSupplier, orderType: currentDraft.订单类型 || current.orderType, laborFee: currentDraft.工费 || current.laborFee, supplierPlateFee: currentDraft.给供应商的版费 || current.supplierPlateFee, material: currentDraft.材质 || current.material, style: currentDraft.款式 || current.style } : current)
  }
  const persistDraft = (currentDetail: LaborDetail, currentDraft: Record<string, string>, currentDetailSave: typeof detailSave, canSaveFields: boolean) => saveFeedback.track(async () => {
    const recordId = laborRecordKey(currentDetail)
    setLaborSaving(true)
    try {
      const requirementsOnly = !laborEditAllowed(roleCodes, currentDetail.laborStatus, { actorUnionId: currentUnionId, assignedQuoterUnionId: currentDetail.quoter?.unionId, legacyLaborId: currentDetail.legacyLaborId })
      const fields = laborDraftChanges(currentDraft, originalDraft.current, requirementsOnly)
      if (Object.keys(fields).length && canSaveFields) {
        await requestJson(`/api/labor-fee-confirmations/${encodeURIComponent(recordId)}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fields }) })
      }
      if (currentDetailSave?.canSave && !(await currentDetailSave.save())) throw new Error('工费明细保存失败，请稍后重试')
      originalDraft.current = { ...currentDraft }
      applyDraftToDetail(currentDraft)
      setOperationRecordsRefreshKey((current) => current + 1)
      return recordId
    } finally {
      setLaborSaving(false)
    }
  })
  const save = () => {
    const currentDetail = detail
    const currentDraft = draft
    const currentDetailSave = detailSave
    if (!currentDetail) return
    const recordId = laborRecordKey(currentDetail)
    startOperation({
      label: '保存工费',
      recordId,
      recordTitle: currentDetail.sku,
      entityPath: 'labor-fee',
      execute: async ({ setStage }) => {
        setStage('process')
        await persistDraft(currentDetail, currentDraft, currentDetailSave, true)
        setStage('finish')
        return recordId
      },
    })
  }
  const runAction = (name: string, reason?: string, options?: { urgent?: boolean }) => {
    const currentDetail = detail
    const currentDraft = draft
    const currentDetailSave = detailSave
    const canSaveFields = Boolean(currentDetail && (laborActionAllowed(roleCodes, 'save', currentDetail.laborStatus, { actorUnionId: currentUnionId, assignedQuoterUnionId: currentDetail.quoter?.unionId }) || requirementsEditable))
    if (!currentDetail) return
    const recordId = laborRecordKey(currentDetail)
    const urgentSubmit = name === 'submit_review' && options?.urgent === true
    startOperation({
      label: urgentSubmit ? '加急提交' : (laborActionLabels[name] ?? name),
      recordId,
      recordTitle: currentDetail.sku,
      entityPath: 'labor-fee',
      execute: async ({ setStage }) => {
        setStage('process')
        if (name !== 'withdraw_review' && name !== 'withdraw_approval' && name !== 'urgent') {
          await persistDraft(currentDetail, currentDraft, currentDetailSave, canSaveFields)
        }
        const result = await requestJson<{ ok?: boolean; status?: string; laborType?: string | null; contractStatus?: string | null; laborId?: string; urgentAt?: string | null }>(`/api/labor-fee-confirmations/${encodeURIComponent(recordId)}/actions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: name, reason: reason ?? '', ...(urgentSubmit ? { urgent: true } : {}) }) })
        setStage('finish')
        if (name === 'increase_labor' && result.laborId) {
          navigate(`/labor-fee/${encodeURIComponent(result.laborId)}`)
          return result.laborId
        }
        const advanced = await advanceToNextWorkflowRecord({
          scope: currentDetail.recordScope,
          recordType: 'laborFee',
          currentRecordId: recordId,
          afterAction: name,
          locationState: location.state,
          navigate,
          notify,
        })
        if (advanced === 'opened') return recordId
        const nextStatus = result.status ?? currentDetail.laborStatus
        setExplicitEditMode(false)
        const nextUrgentAt = 'urgentAt' in result ? result.urgentAt ?? null : currentDetail.urgentAt
        setDetail((current) => current ? {
          ...current,
          laborStatus: nextStatus,
          laborType: result.laborType ?? current.laborType,
          contractStatus: result.contractStatus ?? current.contractStatus,
          urgentAt: nextUrgentAt,
        } : current)
        onUrgentChange?.(laborIsUrgent(nextStatus, nextUrgentAt))
        setOperationRecordsRefreshKey((current) => current + 1)
        return recordId
      },
    })
  }

  const standardFieldsEditable = Boolean(detail && laborActionAllowed(roleCodes, 'save', detail.laborStatus, { actorUnionId: currentUnionId, assignedQuoterUnionId: detail.quoter?.unionId }))
  const legacyEditAllowed = Boolean(detail?.legacyLaborId && laborEditAllowed(roleCodes, detail.laborStatus, { actorUnionId: currentUnionId, assignedQuoterUnionId: detail.quoter?.unionId, legacyLaborId: detail.legacyLaborId }))
  const requirementsEditAllowed = Boolean(detail && laborRequirementsEditAllowed(roleCodes, detail.laborStatus, { actorUnionId: currentUnionId, assignedQuoterUnionId: detail.quoter?.unionId, legacyLaborId: detail.legacyLaborId }))
  const requirementsEditable = explicitEditMode && requirementsEditAllowed
  const fieldsEditable = standardFieldsEditable || (explicitEditMode && legacyEditAllowed)
  const anyFieldsEditable = fieldsEditable || requirementsEditable
  const laborSavingAny = laborSaving || Boolean(detailSave?.saving)
  const laborFieldDirty = anyFieldsEditable && laborAutoSaveFieldsDirty(draft, originalDraft.current, fieldsEditable ? LABOR_CLIENT_SAVE_FIELDS : ['生产要求'])
  const laborCanSave = anyFieldsEditable && (laborFieldDirty || Boolean(detailSave?.canSave) || Boolean(syncSourceRecordId))
  useDetailSaveShortcut({
    canInvoke: anyFieldsEditable && !laborSavingAny,
    onSave: save,
  })
  const leaveWarning = useUnsavedChangesWarning(laborCanSave && !laborSavingAny)
  useDetailErrorNotification(error, '工费详情加载失败', true)
  useDetailAutoSave({
    enabled: autoSaveDetailEdits,
    canSave: laborCanSave,
    saving: laborSavingAny,
    hasSyncDraft: syncRows !== undefined,
    saveKey: [
      JSON.stringify(draft),
      detailSave?.canSave ? String(detailSave.changeSeq ?? 0) : '0',
    ].join('\0'),
    save: async () => {
      if (!detail) return false
      await persistDraft(detail, draft, detailSave, true)
    },
    onError: (reason) => {
      notifyRef.current('failure', readableApiError(reason, '自动保存失败'))
    },
  })
  const canSyncQuote = Boolean(
    detail
    && fieldsEditable
    && hasLaborQuoterPowers(roleCodes)
    && laborWithinJobScope(roleCodes, detail.laborStatus, { actorUnionId: currentUnionId, assignedQuoterUnionId: detail.quoter?.unionId })
    && (detail.laborStatus === '报价处理' || detail.laborStatus === '退回报价')
    && (draft.材质 ?? detail.material ?? '').trim()
    && (draft.款式 ?? detail.style ?? '').trim(),
  )
  const canLinkRelatedQuote = Boolean(detail && laborCanLinkRelatedQuote(roleCodes, detail.laborStatus, { actorUnionId: currentUnionId, assignedQuoterUnionId: detail.quoter?.unionId }))
  const openLinkQuote = useCallback(() => setLinkQuoteOpen(true), [])
  useEffect(() => {
    onRelatedQuoteLinkChange?.(canLinkRelatedQuote, openLinkQuote)
    return () => onRelatedQuoteLinkChange?.(false)
  }, [canLinkRelatedQuote, onRelatedQuoteLinkChange, openLinkQuote])
  const canEditGramWeight = Boolean(
    detail?.designDevUpload
    && fieldsEditable
    && (roleCodes.includes('design_dev') || roleCodes.includes('super_admin') || roleCodes.includes('workspace_editor')),
  )
  const applyLinkQuote = async (quoteRecordId: string) => {
    if (!detail || !canLinkRelatedQuote) return
    const recordId = laborRecordKey(detail)
    if (laborCanSave) await persistDraft(detail, draft, detailSave, true)
    await requestJson(`/api/labor-fee-confirmations/${encodeURIComponent(recordId)}/related-quote`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ quoteRecordId }),
    })
    const next = await requestJson<LaborDetail>(`/api/labor-fee-confirmations/${encodeURIComponent(recordId)}`)
    setDetail({
      ...next,
      productImages: next.productImages ?? [],
      packagingImages: next.packagingImages ?? [],
      logoImages: next.logoImages ?? [],
      cadImages: next.cadImages ?? [],
    })
    const nextDraft = laborDraftFromDetail(next)
    setDraft(nextDraft)
    originalDraft.current = nextDraft
    resetSync()
    onRelatedQuoteChange?.(next.relatedQuoteBusinessId || next.relatedQuoteId || null)
    setOperationRecordsRefreshKey((current) => current + 1)
    notify('success', detail.relatedQuoteId ? '已更换关联报价' : '已关联报价')
  }
  const calculationFieldOverrides = useMemo(() => laborCalculationFieldOverrides(draft), [draft])
  const handleCalculationChange = useCallback((calc: QuoteCalculation) => {
    setCalculation(calc)
    const weight = String(calc.inputs.fields.半成品重量 ?? '')
    setDraft((current) => current.半成品重量 === weight ? current : { ...current, 半成品重量: weight })
  }, [])
  const showLaborFeeTotal = hasLaborQuoterPowers(roleCodes) || roleCodes.includes('boss')
  const images = useMemo(() => detail ? laborImagesFor(detail, imageTab) : [], [detail, imageTab])
  const imageIndex = Math.min(selectedImageIndex, Math.max(images.length - 1, 0))
  const handleSelectTab = useCallback((tab: LaborImageTab) => {
    if (!detail || !laborImagesFor(detail, tab).length) return
    setImageTab(tab)
    setSelectedImageIndex(0)
  }, [detail])

  return (
    <DetailErrorNotifications><section data-detail-page className="flex h-full min-h-0 flex-1 flex-col items-stretch gap-4 overflow-y-auto xl:flex-row xl:overflow-hidden">
      <div data-detail-scroll className="min-h-0 min-w-0 flex-none space-y-4 overflow-visible xl:flex-1 xl:overflow-y-auto">
        {loading && <div className="rounded-lg border border-[#dce5e6] bg-white px-4 py-10 text-center text-sm text-[#607078]"><LoadingStatus>正在加载工费详情...</LoadingStatus></div>}
        {!loading && error && <DetailLoadRetry />}
        {!loading && detail && (
          <LaborDetailProductInfo
            detail={detail}
            showFinalConfirmationImages
            imageTab={imageTab}
            imageIndex={imageIndex}
            onSelectTab={handleSelectTab}
            onSelectImage={setSelectedImageIndex}
            actions={<LaborDetailToolbar detail={detail} roleCodes={roleCodes} currentUnionId={currentUnionId}
              dirty={laborCanSave} saveOutcome={saveFeedback.outcome} autoSave={autoSaveDetailEdits}
              saving={laborSavingAny} editAllowed={legacyEditAllowed || requirementsEditAllowed}
              editMode={explicitEditMode} onEdit={() => setExplicitEditMode(true)} allowSave={anyFieldsEditable}
              canSyncQuote={canSyncQuote} onSyncQuote={() => setSyncCandidatesOpen(true)} onSave={save} onAction={runAction} />}
            canEdit={fieldsEditable}
            canEditProductionRequirements={requirementsEditable}
            canEditGramWeight={canEditGramWeight}
            canManageSilverPrice={hasLaborQuoterPowers(roleCodes)}
            draft={draft}
            onDraftChange={(key, value) => setDraft((current) => ({ ...current, [key]: value }))}
          />
        )}
        {!loading && detail && <QuoteDetailRows
          key={`${laborRecordKey(detail)}:${detail.relatedQuoteId ?? ''}`}
          quoteId={laborRecordKey(detail)}
          endpointBase="/api/labor-fee-confirmations"
          material={draft.材质 ?? detail.material ?? ''}
          style={draft.款式 ?? detail.style ?? ''}
          recognitionResult={detail.recognitionResult ?? null}
          recognitionDetails={detail.recognitionDetails ?? []}
          onSaveStateChange={setDetailSave}
          syncRows={syncRows}
          syncSourceRecordId={syncSourceRecordId}
          onSyncSaved={resetSync}
          syncMarksDirty
          canConfigureReferenceTables={false}
          canEdit={fieldsEditable}
          isSalesView={false}
          showQuoterFormula
          showDetailSection={false}
          calculationFieldOverrides={calculationFieldOverrides}
          onCalculationChange={handleCalculationChange}
        />}
        {!loading && detail && <LaborFeeConfirmationSection detail={detail} canEdit={fieldsEditable} draft={draft} onDraftChange={(key, value) => setDraft((current) => ({ ...current, [key]: value }))} calculation={calculation} showLaborFeeTotal={showLaborFeeTotal} />}
        {!loading && detail && <QuoteOperationRecords recordId={laborRecordKey(detail)} endpointBase="/api/labor-fee-confirmations" refreshKey={operationRecordsRefreshKey} />}
      </div>
      {!loading && detail && <QuoteCommentPanel key={`${laborRecordKey(detail)}:${detail.relatedQuoteId ?? ''}`} recordId={laborRecordKey(detail)} canEdit={canEdit && laborWithinJobScope(roleCodes, detail.laborStatus, { actorUnionId: currentUnionId, assignedQuoterUnionId: detail.quoter?.unionId })} canMarkQuoterComment={laborCanMarkQuoterNotes(roleCodes)} endpointPrefix="/api/labor-fee-confirmations" refreshKey={operationRecordsRefreshKey} remark={detail.businessNote} />}
      {syncCandidatesOpen && detail && canSyncQuote && <QuoteSyncCandidatesModal
        scope={recordScope}
        quoteId={laborRecordKey(detail)}
        candidatesPath={`/api/labor-fee-confirmations/${encodeURIComponent(laborRecordKey(detail))}/sync-candidates`}
        {...laborSyncCandidatesModalProps}
        onSelect={(sourceRecordId) => loadSyncPreview(laborRecordKey(detail), sourceRecordId)}
        onClose={() => setSyncCandidatesOpen(false)}
      />}
      {linkQuoteOpen && detail && canLinkRelatedQuote && <QuoteSyncCandidatesModal
        scope={recordScope}
        quoteId={laborRecordKey(detail)}
        candidatesPath={`/api/labor-fee-confirmations/${encodeURIComponent(laborRecordKey(detail))}/related-quote-candidates`}
        excludedRecordIds={detail.relatedQuoteId ? [detail.relatedQuoteId] : []}
        {...laborLinkQuoteModalProps}
        onSelect={applyLinkQuote}
        onClose={() => setLinkQuoteOpen(false)}
      />}
      {leaveWarning && <UnsavedChangesDialog warning={leaveWarning} />}
    </section></DetailErrorNotifications>
  )
}

export default LaborDetailPage
