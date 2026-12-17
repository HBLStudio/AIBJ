import { DetailErrorNotifications, DetailLoadRetry, useDetailErrorNotification } from './DetailErrorNotifications'
import { UnsavedChangesDialog } from './UnsavedChangesDialog'
import { useDetailSaveFeedback } from './useDetailSaveFeedback'
import { LoadingStatus } from './LoadingStatus'
import { AlertTriangle, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { hasLaborQuoterPowers, laborActionAllowed, laborCanLinkRelatedQuote, laborCanMarkQuoterNotes, laborIsUrgent, laborEditAllowed, laborRequirementsEditAllowed, laborSkuEditAllowed, laborWithinJobScope } from '../../shared/labor-actions'
import type { QuoteCalculation } from '../../shared/quote-calculation'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { LaborDetailProductInfo } from './LaborDetailProductInfo'
import { LaborFeeConfirmationSection } from './LaborFeeConfirmationSection'
import { getLaborDetailId } from './laborDetailRoute'
import { LaborDetailToolbar } from './LaborDetailToolbar'
import { useOperationCenter, useOperationNotify } from './OperationCenter'
import { LABOR_CLIENT_SAVE_FIELDS, laborCalculationFieldOverrides, laborDraftFromDetail } from './laborDetailDraft'
import { laborActionLabels } from './laborActionLabels'
import { saveLaborDetailChanges, type InFlightLaborSave, type LaborDetailSaveState } from './laborDetailSave'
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

export function LaborDetailPage({ recordId, embedded = false, onRecordIdChange, onSystemIdChange, onBitableRecordChange, onLocalLaborIdChange, onLegacyLaborChange, onSkuChange, onRelatedQuoteChange, onRelatedQuoteLinkChange, onUrgentChange, onDirtyChange, onOpenEmbeddedRecord, canEdit = false, roleCodes = [], currentUnionId = null }: { recordId?: string; embedded?: boolean; onRecordIdChange?: (recordId: string | null) => void; onSystemIdChange?: (systemId: string | null) => void; onBitableRecordChange?: (record: BitableRecordReference | null) => void; onLocalLaborIdChange?: (recordId: string | null) => void; onLegacyLaborChange?: (legacy: { id: string; url: string } | null) => void; onSkuChange?: (sku: string | null) => void; onRelatedQuoteChange?: (quoteId: string | null) => void; onRelatedQuoteLinkChange?: (canLink: boolean, open?: () => void) => void; onUrgentChange?: (urgent: boolean) => void; onDirtyChange?: (dirty: boolean) => void; onOpenEmbeddedRecord?: (id: string) => void; canEdit?: boolean; roleCodes?: string[]; currentUnionId?: string | null }) {
  const location = useLocation()
  const locationStateRef = useRef(location.state)
  locationStateRef.current = location.state
  const navigate = useNavigate()
  const startOperation = useOperationCenter()
  const notify = useOperationNotify()
  const notifyRef = useRef(notify)
  notifyRef.current = notify
  const autoSaveDetailEdits = useAutoSaveDetailEdits()
  const laborId = recordId ?? getLaborDetailId(location.pathname)
  const [reloadTick, setReloadTick] = useState(0)
  const saveFeedback = useDetailSaveFeedback(laborId)
  const [detail, setDetail] = useState<LaborDetail | null>(null)
  const recordScope = useAuthorizedRecordScope(detail, '/labor-fee', !embedded)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [imageTab, setImageTab] = useState<LaborImageTab>('product')
  const [selectedImageIndex, setSelectedImageIndex] = useState(0)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const draftRef = useRef(draft)
  draftRef.current = draft
  const originalDraft = useRef<Record<string, string>>({})
  const persistInFlightRef = useRef<InFlightLaborSave | null>(null)
  const [detailSave, setDetailSave] = useState<LaborDetailSaveState | null>(null)
  const detailSaveRef = useRef(detailSave)
  detailSaveRef.current = detailSave
  const [laborSaving, setLaborSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [operationRecordsRefreshKey, setOperationRecordsRefreshKey] = useState(0)
  const [calculation, setCalculation] = useState<QuoteCalculation | null>(null)
  const [syncCandidatesOpen, setSyncCandidatesOpen] = useState(false)
  const [linkQuoteOpen, setLinkQuoteOpen] = useState(false)
  const { rows: syncRows, sourceRecordId: syncSourceRecordId, loadPreview: loadSyncPreview, reset: resetSync } = useLaborDetailSync(setDraft)
  const [explicitEditMode, setExplicitEditMode] = useState(false)

  useEffect(() => {
    if (!laborId) {
      if (embedded) {
        setError(DETAIL_UNAVAILABLE_MESSAGE)
        setDetail(null)
        setLoading(false)
        return
      }
      notifyRef.current('info', DETAIL_UNAVAILABLE_MESSAGE)
      navigate(workspaceListReturnPath(locationStateRef.current, '/labor-fee'), { replace: true })
      return
    }
    let cancelled = false
    let leavePage = false
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    setSaveError(null)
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
        if (!embedded && shouldCanonicalizeDetailId(laborId, next.businessId ?? next.feishuRecordId)) {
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
          if (embedded) {
            setError(DETAIL_UNAVAILABLE_MESSAGE)
            setDetail(null)
            return
          }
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
  }, [laborId, embedded, reloadTick, navigate, onBitableRecordChange, onLegacyLaborChange, onLocalLaborIdChange, onRecordIdChange, onRelatedQuoteChange, onSkuChange, onSystemIdChange, onUrgentChange, resetSync])

  useResolveFeishuRecordId({
    enabled: Boolean(!embedded && laborId && looksLikeLocalUuid(laborId) && detail && !detail.businessId && !detail.feishuRecordId),
    routeId: laborId,
    fetcher: async (id) => { const record = await requestJson<LaborDetail>(`/api/labor-fee-confirmations/${encodeURIComponent(id)}`); return detailPublicRecordId(record.businessId, record.feishuRecordId) },
    onResolved: (id) => navigate(withWorkspaceRecordScope(laborDetailPath(id), recordScope), { replace: true, state: location.state }),
  })

  const applySavedFieldsToDetail = (savedFields: Record<string, string>) => {
    const has = (key: string) => Object.prototype.hasOwnProperty.call(savedFields, key)
    if (has('SKU')) {
      const normalizedSku = savedFields.SKU.trim()
      setDraft((current) => current.SKU === normalizedSku ? current : { ...current, SKU: normalizedSku })
      onSkuChange?.(normalizedSku || null)
    }
    setDetail((current) => current ? {
      ...current,
      ...(has('SKU') ? { sku: savedFields.SKU.trim() || current.sku } : {}),
      ...(has('下单数量') ? { quantity: savedFields.下单数量, quoteQuantity: savedFields.下单数量 } : {}),
      ...(has('生产要求') ? { productionRequirements: savedFields.生产要求 } : {}),
      ...(has('规格') ? { specification: savedFields.规格 } : {}),
      ...(has('品质要求') ? { qualityRequirement: savedFields.品质要求 } : {}),
      ...(has('客户名称') ? { customerName: savedFields.客户名称 } : {}),
      ...(has('倒模重量') ? { castingWeight: savedFields.倒模重量 } : {}),
      ...(has('克重') ? { gramWeight: savedFields.克重 } : {}),
      ...(has('半成品重量') ? { semiFinishedWeight: savedFields.半成品重量 } : {}),
      ...(has('银价') ? { silverPrice: savedFields.银价 } : {}),
      ...(has('金价') ? { goldPrice: savedFields.金价 } : {}),
      ...(has('链接') ? { quoteLink: savedFields.链接 } : {}),
      ...(has('报价信息') ? { quoteInfo: savedFields.报价信息 } : {}),
      ...(has('最终价格') ? { finalPrice: savedFields.最终价格 } : {}),
      ...(has('最终版费') ? { finalPlateFee: savedFields.最终版费 } : {}),
      ...(has('样品费') ? { sampleFee: savedFields.样品费 } : {}),
      ...(has('修改供应商') ? { modifiedSupplier: savedFields.修改供应商, ...(current.laborType === '涨价工费' ? { supplierName: savedFields.修改供应商 || current.supplierName } : {}) } : {}),
      ...(has('工费') ? { laborFee: savedFields.工费 } : {}),
      ...(has('给供应商的版费') ? { supplierPlateFee: savedFields.给供应商的版费 } : {}),
      ...(has('材质') ? { material: savedFields.材质 } : {}),
      ...(has('款式') ? { style: savedFields.款式 } : {}),
    } : current)
  }
  const persistDraft = (
    currentDetail: LaborDetail,
    canSaveFields: boolean,
    waitForInFlight = false,
  ) => saveFeedback.track(async () => {
    const recordId = laborRecordKey(currentDetail)
    const requirementsOnly = !laborEditAllowed(roleCodes, currentDetail.laborStatus, { actorUnionId: currentUnionId, assignedQuoterUnionId: currentDetail.quoter?.unionId, legacyLaborId: currentDetail.legacyLaborId })
    const skuAllowed = !requirementsOnly && laborSkuEditAllowed(roleCodes, currentDetail.laborStatus, {
      actorUnionId: currentUnionId,
      assignedQuoterUnionId: currentDetail.quoter?.unionId,
      directDesignDevEntry: currentDetail.isDirectDesignDevSkuEditable,
    })
    const allowedFields = requirementsOnly
      ? ['生产要求']
      : (skuAllowed ? [...LABOR_CLIENT_SAVE_FIELDS, 'SKU'] : LABOR_CLIENT_SAVE_FIELDS)
    try {
      const result = await saveLaborDetailChanges({
        recordId,
        getDraft: () => draftRef.current,
        originalDraftRef: originalDraft,
        requirementsOnly,
        allowedFields,
        canSaveFields,
        getDetailSave: () => detailSaveRef.current,
        saveFields: async (targetId, fields) => {
          await requestJson(`/api/labor-fee-confirmations/${encodeURIComponent(targetId)}`, {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ fields }),
          })
        },
        applySavedFields: applySavedFieldsToDetail,
        onOperationRecordsRefresh: () => setOperationRecordsRefreshKey((current) => current + 1),
        setLaborSaving,
        inFlightRef: persistInFlightRef,
        waitForInFlight,
      })
      if (result !== false) setSaveError(null)
      return result
    } catch (reason) {
      setSaveError(readableApiError(reason, '保存失败，请稍后重试'))
      throw reason
    }
  })
  const save = () => {
    const currentDetail = detail
    if (!currentDetail || persistInFlightRef.current) return
    const recordId = laborRecordKey(currentDetail)
    startOperation({
      label: '保存工费',
      recordId,
      recordTitle: currentDetail.sku,
      entityPath: 'labor-fee',
      execute: async ({ setStage }) => {
        setStage('process')
        await persistDraft(currentDetail, true)
        setStage('finish')
        return recordId
      },
    })
  }
  const runAction = (name: keyof typeof laborActionLabels, reason?: string, options?: { urgent?: boolean }) => {
    const currentDetail = detail
    const canSaveFields = Boolean(currentDetail && (laborActionAllowed(roleCodes, 'save', currentDetail.laborStatus, { actorUnionId: currentUnionId, assignedQuoterUnionId: currentDetail.quoter?.unionId }) || requirementsEditable))
    if (!currentDetail) return
    const recordId = laborRecordKey(currentDetail)
    const urgentSubmit = name === 'submit_review' && options?.urgent === true
    startOperation({
      label: urgentSubmit ? '加急提交' : laborActionLabels[name],
      recordId,
      recordTitle: currentDetail.sku,
      entityPath: 'labor-fee',
      execute: async ({ setStage }) => {
        setStage('process')
        if (name !== 'withdraw_review' && name !== 'withdraw_approval' && name !== 'urgent' && name !== 'update_labor') {
          await persistDraft(currentDetail, canSaveFields, true)
        }
        const result = await requestJson<{ ok?: boolean; status?: string; laborType?: string | null; contractStatus?: string | null; laborId?: string; urgentAt?: string | null }>(`/api/labor-fee-confirmations/${encodeURIComponent(recordId)}/actions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: name, reason: reason ?? '', ...(urgentSubmit ? { urgent: true } : {}) }) })
        setStage('finish')
        if (name === 'increase_labor' && result.laborId) {
          if (embedded) onOpenEmbeddedRecord?.(result.laborId)
          else navigate(`/labor-fee/${encodeURIComponent(result.laborId)}`)
          return result.laborId
        }
        const advanced = embedded ? 'stay' : await advanceToNextWorkflowRecord({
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
  const canEditSku = Boolean(
    detail
    && fieldsEditable
    && laborSkuEditAllowed(roleCodes, detail.laborStatus, {
      actorUnionId: currentUnionId,
      assignedQuoterUnionId: detail.quoter?.unionId,
      directDesignDevEntry: detail.isDirectDesignDevSkuEditable,
    }),
  )
  const editableSaveFields = useMemo(
    () => fieldsEditable
      ? (canEditSku ? [...LABOR_CLIENT_SAVE_FIELDS, 'SKU'] : LABOR_CLIENT_SAVE_FIELDS)
      : ['生产要求'],
    [fieldsEditable, canEditSku],
  )
  const trimmedDraftSku = (draft.SKU ?? '').trim()
  const skuValidationError = canEditSku
    ? (!trimmedDraftSku ? 'SKU 不能为空' : trimmedDraftSku.length > 200 ? 'SKU 长度不能超过 200 个字符' : null)
    : null
  const anyFieldsEditable = fieldsEditable || requirementsEditable
  const laborSavingAny = laborSaving || Boolean(detailSave?.saving)
  const laborFieldDirty = anyFieldsEditable && laborAutoSaveFieldsDirty(draft, originalDraft.current, editableSaveFields)
  const laborCanSave = anyFieldsEditable && (laborFieldDirty || Boolean(detailSave?.canSave) || Boolean(syncSourceRecordId))
  useDetailSaveShortcut({
    canInvoke: anyFieldsEditable && !laborSavingAny,
    onSave: save,
  })
  const laborDirty = laborCanSave && !laborSavingAny
  useEffect(() => { onDirtyChange?.(laborDirty) }, [laborDirty, onDirtyChange])
  const leaveWarning = useUnsavedChangesWarning(laborDirty)
  useDetailErrorNotification(error, '工费详情加载失败', true)
  useDetailAutoSave({
    enabled: autoSaveDetailEdits,
    canSave: laborCanSave,
    saving: laborSavingAny,
    hasSyncDraft: syncRows !== undefined,
    blocked: Boolean(skuValidationError),
    saveKey: [
      JSON.stringify(draft),
      detailSave?.canSave ? String(detailSave.changeSeq ?? 0) : '0',
    ].join('\0'),
    save: async () => {
      if (!detail || persistInFlightRef.current) return false
      await persistDraft(detail, true)
    },
    onError: (reason) => {
      notifyRef.current('failure', '自动保存失败', readableApiError(reason, '自动保存失败'), 0)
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
    if (laborCanSave) await persistDraft(detail, true, true)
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
        {loading && <div className="rounded-lg border border-border bg-white px-4 py-10 text-center text-sm text-muted"><LoadingStatus>正在加载工费详情...</LoadingStatus></div>}
        {!loading && error && <DetailLoadRetry message={embedded ? error : undefined} onRetry={embedded ? () => setReloadTick((value) => value + 1) : undefined} />}
        {!loading && detail && saveError && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#e6aa9c] bg-[#fff7f5] px-4 py-3 text-sm text-[#8f3826]">
            <div className="flex min-w-0 flex-1 items-start gap-2">
              <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-[#a94a36]" />
              <span className="break-words">{saveError}</span>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {anyFieldsEditable && (
                <button
                  type="button"
                  disabled={laborSavingAny}
                  onClick={save}
                  className="h-8 rounded-md border border-[#d99180] bg-white px-3 text-xs font-semibold text-[#8f3826] hover:bg-[#fff0ec] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  重试保存
                </button>
              )}
              <button
                type="button"
                aria-label="关闭保存失败提示"
                onClick={() => setSaveError(null)}
                className="grid size-7 place-items-center rounded-md text-[#8f3826] hover:bg-[#ffe9e3]"
              >
                <X size={14} />
              </button>
            </div>
          </div>
        )}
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
            canEditSku={canEditSku}
            skuError={skuValidationError}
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
