import { LoadingStatus } from './LoadingStatus'
import { useSupplierRosterChanges } from './useSupplierRosterChanges'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { ApiError, requestJson } from './apiClient'
import { displayContractLaborType } from './contractTypes'
import { getContractDetailId } from './contractDetailRoute'
import { readableApiError } from './errorMessages'
import { LaborDetailProductInfo } from './LaborDetailProductInfo'
import { LaborFeeConfirmationSection } from './LaborFeeConfirmationSection'
import { firstLaborImageTab, laborImagesFor } from './laborImageTabs'
import type { LaborDetail, LaborImageTab } from './laborTypes'
import { laborRecordKey } from './laborTypes'
import { numericCastingWeight, qualityRequirementValue } from './quote-detail-format'
import { QuoteCommentPanel } from './QuoteCommentPanel'
import { QuoteDetailRows } from './QuoteDetailRows'
import { QuoteOperationRecords } from './QuoteOperationRecords'
import { useOperationNotify } from './OperationCenter'
import { useFocusFirstError } from './focusFirstError'
import { DETAIL_UNAVAILABLE_MESSAGE, isDetailUnavailableError, workspaceListReturnPath } from './workspaceReturnPath'
import { contractDetailPath, detailPublicRecordId, shouldCanonicalizeDetailId, useResolveFeishuRecordId, type BitableRecordReference } from './detailRecordId'
import { looksLikeLocalUuid } from '../../shared/job-labels'
import { laborCalculationFieldOverrides } from './laborDetailDraft'
import { UiButton } from './UiButton'
import { ConfirmDialog } from './ConfirmDialog'
import { UnsavedChangesDialog } from './UnsavedChangesDialog'
import { useUnsavedChangesWarning } from './useUnsavedChangesWarning'
import { useDetailSaveShortcut } from './detailSaveShortcut'
import { DetailSaveFeedback } from './DetailSaveFeedback'
import { useDetailSaveFeedback } from './useDetailSaveFeedback'
import { CONTRACT_PENDING_CHANGE_LABEL } from '../../shared/contract-export-access'
import { previewHasPermission, type AdminPreviewPermission } from './adminUserSwitcherModel'
import { useDocumentDetailAccess } from './documentDetailAccessContext'
import { SrmDeliveryProgressCard } from './SrmDeliveryProgressCard'
import { CircleAlert, RefreshCw } from 'lucide-react'

const SRM_PROGRESS_CONTRACT_STATUSES = new Set([
  '已下发',
  '已变更',
  '已变更已下发',
  '变更待下发',
  '变更已重发',
  '已下发供应商',
  '合同已变更',
])

function contractDraft(detail: LaborDetail): Record<string, string> {
  return {
    SKU: detail.sku ?? '',
    生产要求: detail.productionRequirements ?? '',
    规格: detail.specification ?? '',
    品质要求: qualityRequirementValue(detail.qualityRequirement),
    客户名称: detail.customerName ?? '',
    下单数量: detail.quoteQuantity || detail.quantity || '',
    倒模重量: numericCastingWeight(detail.castingWeight),
    半成品重量: detail.semiFinishedWeight ?? '',
    银价: detail.silverPrice ?? '',
    金价: detail.goldPrice ?? '',
    链接: detail.quoteLink ?? '',
    报价信息: detail.quoteInfo ?? '',
    供应商: detail.supplierName ?? '',
    订单类型: detail.orderType ?? '',
    工费类型: displayContractLaborType(detail.laborType),
    工费: detail.laborFee ?? '',
    给供应商的版费: detail.supplierPlateFee ?? '',
    最终价格: detail.finalPrice ?? '',
    最终版费: detail.finalPlateFee ?? '',
    样品费: detail.sampleFee ?? '',
    预计到仓库时间: detail.expectedWarehouseTime ?? '',
    修改供应商: detail.modifiedSupplier || detail.supplierName || '',
    材质: detail.material ?? '',
    款式: detail.style ?? '',
  }
}

export function ContractDetailPage({
  recordId,
  embedded = false,
  onRecordIdChange,
  onSystemIdChange,
  onBitableRecordChange,
  onSkuChange,
  onDirtyChange,
}: {
  recordId?: string
  embedded?: boolean
  onRecordIdChange?: (recordId: string | null) => void
  onSystemIdChange?: (systemId: string | null) => void
  onBitableRecordChange?: (record: BitableRecordReference | null) => void
  onSkuChange?: (sku: string | null) => void
  onDirtyChange?: (dirty: boolean) => void
}) {
  const { previewUser } = useDocumentDetailAccess()
  const location = useLocation()
  const navigate = useNavigate()
  const notify = useOperationNotify()
  const notifyRef = useRef(notify)
  notifyRef.current = notify
  const contractId = recordId ?? getContractDetailId(location.pathname)
  const [detail, setDetail] = useState<LaborDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [rosterRevision, setRosterRevision] = useState(0)
  useSupplierRosterChanges(() => setRosterRevision((value) => value + 1), Boolean(contractId))
  const [imageTab, setImageTab] = useState<LaborImageTab>('product')
  const [selectedImageIndex, setSelectedImageIndex] = useState(0)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const originalDraft = useRef<Record<string, string>>({})
  const loadedContractId = useRef<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [savedRevision, setSavedRevision] = useState(0)
  const [reloadTick, setReloadTick] = useState(0)
  const [updateLaborOpen, setUpdateLaborOpen] = useState(false)
  const [updateLaborReason, setUpdateLaborReason] = useState('')
  const [updateLaborBusy, setUpdateLaborBusy] = useState(false)
  const [updateLaborError, setUpdateLaborError] = useState<string | null>(null)
  const saveFeedback = useDetailSaveFeedback(contractId)
  const previewPermissions: AdminPreviewPermission[] | undefined = previewUser && !previewUser.previewRoleCode
    ? previewUser.permissions
    : undefined
  const canUpdateLabor = Boolean(detail?.canUpdateLabor)
    && (!previewPermissions || previewHasPermission(previewPermissions, 'contract', 'contract.update_labor'))
  const canSaveFields = Boolean(detail?.fieldSaveToken && detail.editableFields?.includes('最终价格'))
  const changes = Object.fromEntries(['生产要求', '最终价格', '最终版费']
    .filter(key => detail?.editableFields?.includes(key) && draft[key] !== originalDraft.current[key])
    .map(key => [key, draft[key] ?? '']))
  const dirty = canSaveFields && Object.keys(changes).length > 0
  const dirtyRef = useRef(dirty)
  dirtyRef.current = dirty
  const contractDirty = dirty && !saving
  useEffect(() => { onDirtyChange?.(contractDirty) }, [contractDirty, onDirtyChange])
  const leaveWarning = useUnsavedChangesWarning(contractDirty)
  useFocusFirstError(error)

  useEffect(() => {
    if (loadedContractId.current === contractId && dirtyRef.current) return
    if (!contractId) {
      if (embedded) {
        setError(DETAIL_UNAVAILABLE_MESSAGE)
        setDetail(null)
        setLoading(false)
        return
      }
      notifyRef.current('info', DETAIL_UNAVAILABLE_MESSAGE)
      navigate(workspaceListReturnPath(location.state, '/supplier-contracts'), { replace: true })
      return
    }
    let cancelled = false
    let leavePage = false
    const controller = new AbortController()
    setLoading(true)
    setDetail(null)
    onRecordIdChange?.(null)
    onSkuChange?.(null)
    requestJson<LaborDetail>(`/api/supplier-contracts/${encodeURIComponent(contractId)}`, { signal: controller.signal })
      .then((next) => {
        if (cancelled) return
        const record = {
          ...next,
          productImages: next.productImages ?? [],
          packagingImages: next.packagingImages ?? [],
          logoImages: next.logoImages ?? [],
          cadImages: next.cadImages ?? [],
          followerNote: null,
          businessNote: null,
        }
        // Supplier roster refreshes must not replace an unsaved contract draft.
        loadedContractId.current = contractId
        setDetail(record)
        setImageTab(firstLaborImageTab(record))
        const initialDraft = contractDraft(record)
        originalDraft.current = initialDraft
        setDraft(initialDraft)
        setSelectedImageIndex(0)
        onRecordIdChange?.(detailPublicRecordId(record.businessId, record.feishuRecordId, record.id))
        onSystemIdChange?.(record.businessId?.trim() || record.id?.trim() || null)
        const feishuRecordId = record.feishuRecordId?.trim() ?? ''
        onBitableRecordChange?.(feishuRecordId ? { id: feishuRecordId, url: record.bitableRecordUrl?.trim() || null } : null)
        if (!embedded && shouldCanonicalizeDetailId(contractId, record.businessId ?? record.feishuRecordId)) {
          navigate(contractDetailPath((record.businessId ?? record.feishuRecordId)!), { replace: true, state: location.state })
          return
        }
        onSkuChange?.(record.sku || null)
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
          navigate(workspaceListReturnPath(location.state, '/supplier-contracts'), { replace: true })
          return
        }
        setError(readableApiError(reason, '无法连接合同下单服务'))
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
      onSkuChange?.(null)
    }
  }, [contractId, embedded, location.state, navigate, onBitableRecordChange, onRecordIdChange, onSkuChange, onSystemIdChange, reloadTick, rosterRevision])

  useResolveFeishuRecordId({
    enabled: Boolean(!embedded && contractId && looksLikeLocalUuid(contractId) && detail && !detail.businessId && !detail.feishuRecordId),
    routeId: contractId,
    fetcher: async (id) => { const record = await requestJson<LaborDetail>(`/api/supplier-contracts/${encodeURIComponent(id)}`); return detailPublicRecordId(record.businessId, record.feishuRecordId) },
    onResolved: (id) => navigate(contractDetailPath(id), { replace: true, state: location.state }),
  })

  const calculationFieldOverrides = useMemo(() => laborCalculationFieldOverrides(draft), [draft])
  const images = useMemo(() => detail ? laborImagesFor(detail, imageTab) : [], [detail, imageTab])
  const imageIndex = Math.min(selectedImageIndex, Math.max(images.length - 1, 0))
  const handleSelectTab = useCallback((tab: LaborImageTab) => {
    if (!detail || !laborImagesFor(detail, tab).length) return
    setImageTab(tab)
    setSelectedImageIndex(0)
  }, [detail])

  const save = async () => {
    if (!detail || !dirty || saving) return
    setSaving(true)
    setError(null)
    try {
      await saveFeedback.track(async () => {
        await requestJson(`/api/supplier-contracts/${encodeURIComponent(laborRecordKey(detail))}`, {
          method: 'PUT', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ fields: changes, fieldSaveToken: detail.fieldSaveToken }),
        })
        const next = await requestJson<LaborDetail>(`/api/supplier-contracts/${encodeURIComponent(laborRecordKey(detail))}`)
        setDetail(next)
        const nextDraft = contractDraft(next)
        originalDraft.current = nextDraft
        setDraft(nextDraft)
        setSavedRevision(value => value + 1)
        notify('success', '合同资料已保存至关联工费，已归档文件保持。')
      })
    } catch (reason) {
      const message = reason instanceof ApiError && reason.code === 'contract_source_changed'
        ? '关联资料已变化，本次草稿已保留。请先核对最新资料后再保存。'
        : reason instanceof ApiError && reason.code === 'contract_edit_forbidden'
          ? '当前已无合同资料编辑权限，本次草稿已保留。'
          : readableApiError(reason, '合同资料保存失败，草稿已保留，请重试。')
      setError(message)
    } finally { setSaving(false) }
  }

  useDetailSaveShortcut({ canInvoke: Boolean(canSaveFields && dirty && !saving), onSave: () => { void save() } })

  const readLatest = async () => {
    if (!detail || saving) return
    setSaving(true)
    try {
      const next = await requestJson<LaborDetail>(`/api/supplier-contracts/${encodeURIComponent(laborRecordKey(detail))}`)
      const nextDraft = contractDraft(next)
      originalDraft.current = nextDraft
      setDetail(next)
      setDraft({ ...nextDraft, ...changes })
      setError(null)
      notify('info', '已读取最新资料并保留本次改动，请核对后再保存。')
    } catch (reason) {
      setError(readableApiError(reason, '最新合同资料读取失败，草稿已保留。'))
    } finally { setSaving(false) }
  }

  const runUpdateLabor = async () => {
    if (!detail || !canUpdateLabor || updateLaborBusy) return
    const reason = updateLaborReason.trim()
    setUpdateLaborBusy(true)
    setUpdateLaborError(null)
    try {
      await requestJson('/api/supplier-contracts/update-labor', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ recordIds: [detail.id], ...(reason ? { reason } : {}) }),
      })
      setUpdateLaborOpen(false)
      setUpdateLaborReason('')
      setReloadTick((value) => value + 1)
      setSavedRevision((value) => value + 1)
      notify('success', '已发起更新工费，工费已退回核算中并通知报价员，合同变为待提交变更。')
    } catch (reasonError) {
      setUpdateLaborError(readableApiError(reasonError, '更新工费发起失败，请稍后重试。'))
    } finally {
      setUpdateLaborBusy(false)
    }
  }

  return (
    <>
    <section data-detail-page className="flex h-full min-h-0 flex-1 flex-col items-stretch gap-4 overflow-y-auto xl:flex-row xl:overflow-hidden">
      <div data-detail-scroll className="min-h-0 min-w-0 flex-1 space-y-4 overflow-visible xl:overflow-y-auto">
        {loading && <div className="rounded-lg border border-border bg-white px-4 py-10 text-center text-sm text-muted"><LoadingStatus>正在加载合同详情...</LoadingStatus></div>}
        {!loading && error && <div role="alert" tabIndex={-1} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-danger-border bg-danger-surface px-4 py-3 text-sm text-danger">
          <div className="flex min-w-0 flex-1 items-start gap-2"><CircleAlert size={17} aria-hidden="true" className="mt-0.5 shrink-0" /><span>{error}</span></div>
          {detail
            ? <UiButton size="sm" disabled={saving} onClick={() => void readLatest()}>读取最新资料并保留草稿</UiButton>
            : <UiButton size="sm" icon={RefreshCw} onClick={() => setReloadTick(value => value + 1)}>重新加载</UiButton>}
        </div>}
        {!loading && detail && (
          <fieldset disabled={saving} className="min-w-0"><LaborDetailProductInfo
            detail={detail}
            imageTab={imageTab}
            imageIndex={imageIndex}
            onSelectTab={handleSelectTab}
            onSelectImage={setSelectedImageIndex}
            actions={(canSaveFields || canUpdateLabor) ? <div className="flex flex-wrap items-center gap-3">
              {canUpdateLabor && <UiButton icon={RefreshCw} disabled={saving || updateLaborBusy} onClick={() => { setUpdateLaborError(null); setUpdateLaborReason(''); setUpdateLaborOpen(true) }}>更新工费</UiButton>}
              {canSaveFields && <>
                <DetailSaveFeedback dirty={dirty} saving={saving} outcome={saveFeedback.outcome} />
                <span className="hidden text-xs text-muted sm:inline">保存至关联工费，归档文件保持</span>
                <UiButton variant="primary" disabled={!dirty || saving} onClick={() => void save()}>{saving ? '正在保存…' : '保存'}</UiButton>
              </>}
            </div> : null}
            canEdit={false}
            canEditProductionRequirements={canSaveFields}
            canManageSilverPrice={false}
            draft={draft}
            onDraftChange={(key, value) => setDraft(current => ({ ...current, [key]: value }))}
          /></fieldset>
        )}
        {!loading && detail && SRM_PROGRESS_CONTRACT_STATUSES.has((detail.contractStatus ?? '').trim()) && (
          <SrmDeliveryProgressCard
            key={`srm-${detail.id}-${savedRevision}`}
            endpoint={`/api/supplier-contracts/${encodeURIComponent(laborRecordKey(detail))}/srm-delivery-progress`}
          />
        )}
        {!loading && detail && <QuoteDetailRows
          quoteId={laborRecordKey(detail)}
          endpointBase="/api/supplier-contracts"
          material={draft.材质 ?? detail.material ?? ''}
          style={draft.款式 ?? detail.style ?? ''}
          recognitionResult={detail.recognitionResult ?? null}
          recognitionDetails={detail.recognitionDetails ?? []}
          canConfigureReferenceTables={false}
          canEdit={false}
          isSalesView={false}
          showQuoterFormula
          showDetailSection={false}
          calculationFieldOverrides={calculationFieldOverrides}
        />}
        {!loading && detail && <fieldset disabled={saving} className="min-w-0"><LaborFeeConfirmationSection detail={detail} canEdit={canSaveFields} draft={draft} onDraftChange={(key, value) => setDraft(current => ({ ...current, [key]: value }))} /></fieldset>}
        {!loading && detail && <QuoteOperationRecords key={savedRevision} recordId={laborRecordKey(detail)} endpointBase="/api/supplier-contracts" />}
      </div>
      {!loading && detail && <QuoteCommentPanel recordId={laborRecordKey(detail)} canEdit={false} canMarkQuoterComment={false} endpointPrefix="/api/supplier-contracts" />}
    </section>
    {updateLaborOpen && <ConfirmDialog
      title="更新工费"
      message={`将为当前合同发起更新工费。\n工费将退回「工费核算中」并通知本单报价员重新核算，合同状态变为「${CONTRACT_PENDING_CHANGE_LABEL}」。`}
      detailsLabel="本次发起后"
      details={['合同状态：待提交变更', '工费状态：退回工费核算中（更新工费）', '本单报价员收到飞书通知', '重新审核通过后，原已下发合同进入「变更待下发」']}
      confirmLabel="确认更新工费"
      variant="warning"
      busy={updateLaborBusy}
      error={updateLaborError}
      onConfirm={() => { void runUpdateLabor() }}
      onCancel={() => { if (!updateLaborBusy) { setUpdateLaborOpen(false); setUpdateLaborError(null); setUpdateLaborReason('') } }}
    >
      <label className="block">
        <span className="mb-1.5 block text-sm font-medium text-text">更新说明（选填）</span>
        <textarea
          aria-label="更新说明（选填）"
          placeholder="可补充需要更新工费的原因，将同步通知报价员"
          value={updateLaborReason}
          onChange={(event) => setUpdateLaborReason(event.target.value)}
          rows={3}
          maxLength={2000}
          disabled={updateLaborBusy}
          className="w-full resize-y rounded-control border border-border bg-surface px-3 py-2 text-sm text-ink outline-none transition-colors focus:border-brand focus:ring-2 focus:ring-brand-surface-hover"
        />
      </label>
    </ConfirmDialog>}
    {leaveWarning && <UnsavedChangesDialog warning={leaveWarning} />}
    </>
  )
}

export default ContractDetailPage
