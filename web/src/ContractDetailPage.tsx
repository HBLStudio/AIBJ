import { LoadingStatus } from './LoadingStatus'
import { useSupplierRosterChanges } from './useSupplierRosterChanges'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { requestJson } from './apiClient'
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
    预计到仓库时间: detail.expectedWarehouseTime ?? '',
    修改供应商: detail.modifiedSupplier || detail.supplierName || '',
    材质: detail.material ?? '',
    款式: detail.style ?? '',
  }
}

export function ContractDetailPage({
  onRecordIdChange,
  onSystemIdChange,
  onBitableRecordChange,
  onSkuChange,
}: {
  onRecordIdChange?: (recordId: string | null) => void
  onSystemIdChange?: (systemId: string | null) => void
  onBitableRecordChange?: (record: BitableRecordReference | null) => void
  onSkuChange?: (sku: string | null) => void
}) {
  const location = useLocation()
  const navigate = useNavigate()
  const notify = useOperationNotify()
  const notifyRef = useRef(notify)
  notifyRef.current = notify
  const contractId = getContractDetailId(location.pathname)
  const [detail, setDetail] = useState<LaborDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [rosterRevision, setRosterRevision] = useState(0)
  useSupplierRosterChanges(() => setRosterRevision((value) => value + 1), Boolean(contractId))
  const [imageTab, setImageTab] = useState<LaborImageTab>('product')
  const [selectedImageIndex, setSelectedImageIndex] = useState(0)
  const [draft, setDraft] = useState<Record<string, string>>({})
  useFocusFirstError(error)

  useEffect(() => {
    if (!contractId) {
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
        setDetail(record)
        setImageTab(firstLaborImageTab(record))
        setDraft(contractDraft(record))
        setSelectedImageIndex(0)
        onRecordIdChange?.(detailPublicRecordId(record.businessId, record.feishuRecordId, record.id))
        onSystemIdChange?.(record.businessId?.trim() || record.id?.trim() || null)
        const feishuRecordId = record.feishuRecordId?.trim() ?? ''
        onBitableRecordChange?.(feishuRecordId ? { id: feishuRecordId, url: record.bitableRecordUrl?.trim() || null } : null)
        if (shouldCanonicalizeDetailId(contractId, record.businessId ?? record.feishuRecordId)) {
          navigate(contractDetailPath((record.businessId ?? record.feishuRecordId)!), { replace: true, state: location.state })
          return
        }
        onSkuChange?.(record.sku || null)
        setError(null)
      })
      .catch((reason) => {
        if (cancelled) return
        if (isDetailUnavailableError(reason)) {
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
  }, [contractId, location.state, navigate, onBitableRecordChange, onRecordIdChange, onSkuChange, onSystemIdChange, rosterRevision])

  useResolveFeishuRecordId({
    enabled: Boolean(contractId && looksLikeLocalUuid(contractId) && detail && !detail.businessId && !detail.feishuRecordId),
    routeId: contractId,
    fetcher: async (id) => { const record = await requestJson<LaborDetail>(`/api/supplier-contracts/${encodeURIComponent(id)}`); return detailPublicRecordId(record.businessId, record.feishuRecordId) },
    onResolved: (id) => navigate(contractDetailPath(id), { replace: true, state: location.state }),
  })

  const calculationFieldOverrides = useMemo(() => ({
    ...(draft.银价?.trim() ? { 银价: draft.银价 } : {}),
    ...(draft.倒模重量?.trim() ? { 倒模重量: draft.倒模重量 } : {}),
    ...(draft.金价?.trim() ? { 足金金价: draft.金价 } : {}),
    ...(draft.规格?.trim() ? { 规格: draft.规格 } : {}),
  }), [draft.银价, draft.倒模重量, draft.金价, draft.规格])
  const images = useMemo(() => detail ? laborImagesFor(detail, imageTab) : [], [detail, imageTab])
  const imageIndex = Math.min(selectedImageIndex, Math.max(images.length - 1, 0))
  const handleSelectTab = useCallback((tab: LaborImageTab) => {
    if (!detail || !laborImagesFor(detail, tab).length) return
    setImageTab(tab)
    setSelectedImageIndex(0)
  }, [detail])

  return (
    <>
    <section data-detail-page className="flex h-full min-h-0 flex-1 flex-col items-stretch gap-4 overflow-y-auto xl:flex-row xl:overflow-hidden">
      <div data-detail-scroll className="min-h-0 min-w-0 flex-1 space-y-4 overflow-visible xl:overflow-y-auto">
        {loading && <div className="rounded-lg border border-[#dce5e6] bg-white px-4 py-10 text-center text-sm text-[#607078]"><LoadingStatus>正在加载合同详情...</LoadingStatus></div>}
        {!loading && error && <div role="alert" tabIndex={-1} className="rounded-lg border border-[#f4c8be] bg-[#fff7f5] px-4 py-3 text-sm text-[#a94a36]">{error}</div>}
        {!loading && detail && (
          <LaborDetailProductInfo
            detail={detail}
            imageTab={imageTab}
            imageIndex={imageIndex}
            onSelectTab={handleSelectTab}
            onSelectImage={setSelectedImageIndex}
            actions={null}
            canEdit={false}
            canManageSilverPrice={false}
            draft={draft}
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
        {!loading && detail && <LaborFeeConfirmationSection detail={detail} canEdit={false} draft={draft} />}
        {!loading && detail && <QuoteOperationRecords recordId={laborRecordKey(detail)} endpointBase="/api/supplier-contracts" />}
      </div>
      {!loading && detail && <QuoteCommentPanel recordId={laborRecordKey(detail)} canEdit={false} canMarkQuoterComment={false} endpointPrefix="/api/supplier-contracts" />}
    </section>
    </>
  )
}

export default ContractDetailPage
