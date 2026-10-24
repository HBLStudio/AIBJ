import { LoadingStatus } from './LoadingStatus'
import { useProductionPurchaserRefresh } from './useSupplierRosterChanges'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, RefreshCw, Save } from 'lucide-react'
import { useDetailSaveShortcut } from './detailSaveShortcut'
import { useLocation, useNavigate } from 'react-router'
import { requestJson } from './apiClient'
import { ConfirmDialog } from './ConfirmDialog'
import { ProductionConfirmOrderDialog } from './ProductionConfirmOrderDialog'
import { ProductionSupplementaryAssignment } from './ProductionSupplementaryAssignment'
import { ProductionConfirmSupplierDialog } from './ProductionConfirmSupplierDialog'
import { ProductionBulkQuantityDialog } from './ProductionBulkQuantityDialog'
import { ProductionTaskUpload } from './ProductionCurrentTask'
import { ProductionDetailImagePane } from './ProductionDetailImagePane'
import { ProductionDetailProductInfo } from './ProductionDetailProductInfo'
import { ProductionSampleCapture } from './ProductionSampleCapture'
import { ProductionWorkflowWorkspace } from './ProductionWorkflowWorkspace'
import { ProductionWorkflowProgress } from './ProductionWorkflowProgress'
import { ProductionMobileSampleWorkspace } from './ProductionMobileSampleWorkspace'
import { QuoteCommentPanel } from './QuoteCommentPanel'
import { UiSplitButton } from './UiSplitButton'
import { useUnsavedChangesWarning } from './useUnsavedChangesWarning'
import { nextProductionImageTab, productionImagesFor, productionPreferredImageTab, type ProductionImageTab } from './productionImageTabs'
import { productionCurrentTask } from '../../shared/production-current-task'
import { productionWorkflowSteps } from '../../shared/production-workflow-steps'
import { isMobileProductionClient, isProductionImageAttachment, isProductionVideoAttachment } from '../../shared/production-media'
import { readableApiError } from './errorMessages'
import { UiButton } from './UiButton'
import { useOperationNotify } from './OperationCenter'
import { getProductionDetailId } from './productionDetailRoute'
import { DETAIL_UNAVAILABLE_MESSAGE, isDetailUnavailableError, workspaceListReturnPath } from './workspaceReturnPath'
import {
  productionPayloadText,
  type ProductionDetail,
} from './productionWorkspaceTypes'

export function ProductionDetailPage({
  onRecordIdChange,
  canSalesAct = false,
  canFollowAct = false,
}: {
  onRecordIdChange: (recordId: string | null) => void
  canSalesAct?: boolean
  canFollowAct?: boolean
}) {
  const navigate = useNavigate()
  const location = useLocation()
  const queryClient = useQueryClient()
  const [actionHost, setActionHost] = useState<HTMLDivElement | null>(null)
  const notify = useOperationNotify()
  const orderId = getProductionDetailId(location.pathname)
  useProductionPurchaserRefresh(orderId)
  const draftOrderId = useRef<string | null>(null)
  const [actionRefreshing, setActionRefreshing] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [sku, setSku] = useState('')
  const [productionRequirements, setProductionRequirements] = useState('')
  const [followerSku, setFollowerSku] = useState('')
  const [followerRequirements, setFollowerRequirements] = useState('')
  const [cadFiles, setCadFiles] = useState<File[]>([])
  const [sampleFiles, setSampleFiles] = useState<File[]>([])
  const [moldFiles, setMoldFiles] = useState<File[]>([])
  const [bulkQuantity, setBulkQuantity] = useState('')
  const [bulkQuantityOpen, setBulkQuantityOpen] = useState(false)
  const [commentsRefreshKey, setCommentsRefreshKey] = useState(0)
  const [imageTab, setImageTab] = useState<ProductionImageTab>('product')
  const [imageIndex, setImageIndex] = useState(0)
  const [cadIndex, setCadIndex] = useState(0)
  const [sampleIndex, setSampleIndex] = useState(0)
  const [reasonOpen, setReasonOpen] = useState<{ result: string } | null>(null)
  const [confirmOpen, setConfirmOpen] = useState<'remake-return' | 'void' | null>(null)
  const detailQuery = useQuery<ProductionDetail, unknown>({
    queryKey: ['production-order-detail', orderId],
    enabled: Boolean(orderId),
    queryFn: () => requestJson<ProductionDetail>(`/api/production-workspace/${encodeURIComponent(orderId!)}`),
  })
  const saveMutation = useMutation({
    mutationFn: (body: FormData) => requestJson(`/api/production-workspace/${encodeURIComponent(orderId!)}`, { method: 'PATCH', body }),
  })
  const actionMutation = useMutation({
    mutationFn: ({ body, extraHeaders }: { body: Record<string, unknown>; extraHeaders?: HeadersInit }) => requestJson(`/api/production-workspace/${encodeURIComponent(orderId!)}/actions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...extraHeaders },
      body: JSON.stringify(body),
    }),
  })
  const detail = detailQuery.data ?? null
  const pageError = detailQuery.error && !isDetailUnavailableError(detailQuery.error)
    ? readableApiError(detailQuery.error, DETAIL_UNAVAILABLE_MESSAGE)
    : null
  const canEditSalesFields = detail?.canEditSalesFields ?? canSalesAct
  const canEditFollowerFields = detail?.canEditFollowerFields ?? canFollowAct
  const mobileClient = useMemo(() => typeof navigator !== 'undefined' && isMobileProductionClient(navigator.userAgent, navigator.platform, navigator.maxTouchPoints), [])

  useEffect(() => {
    if (detailQuery.error && isDetailUnavailableError(detailQuery.error)) {
      navigate(workspaceListReturnPath(location.state, '/production-orders'), { replace: true })
    }
  }, [detailQuery.error, location.state, navigate])

  useEffect(() => {
    draftOrderId.current = null
    setActionError(null)
    setSku('')
    setProductionRequirements('')
    setFollowerSku('')
    setFollowerRequirements('')
    setCadFiles([])
    setSampleFiles([])
    setMoldFiles([])
    setImageIndex(0)
    setCadIndex(0)
    setSampleIndex(0)
    setReasonOpen(null)
    setConfirmOpen(null)
    setBulkQuantity('')
    setBulkQuantityOpen(false)
  }, [orderId])

  useEffect(() => {
    if (!detail || !orderId || draftOrderId.current === orderId) return
    draftOrderId.current = orderId
    setSku(detail.sku || '')
    setProductionRequirements(detail.productionRequirements || '')
    setFollowerSku(detail.followerSkuVisible === false ? '' : productionPayloadText(detail.payload, 'followerSku'))
    setFollowerRequirements(productionPayloadText(detail.payload, 'followerRequirements'))
    setCadFiles([])
    setSampleFiles([])
    setMoldFiles([])
    setImageIndex(0)
    setCadIndex(0)
    setSampleIndex(0)
    setReasonOpen(null)
  }, [detail, orderId])

  useEffect(() => {
    if (!detail) return
    onRecordIdChange(detail.feishuRecordId ?? detail.id)
  }, [detail, onRecordIdChange])

  const task = useMemo(
    () => productionCurrentTask({ status: detail?.status, orderType: detail?.orderType, canSales: canSalesAct, canFollow: canFollowAct }),
    [canFollowAct, canSalesAct, detail?.orderType, detail?.status],
  )

  const dirty = Boolean(detail && !detail.voided && (
    sku !== (detail.sku || '')
    || productionRequirements !== (detail.productionRequirements || '')
    || followerSku !== productionPayloadText(detail.payload, 'followerSku')
    || followerRequirements !== productionPayloadText(detail.payload, 'followerRequirements')
    || cadFiles.length > 0
    || sampleFiles.length > 0
    || moldFiles.length > 0
  ))
  const busy = actionRefreshing || saveMutation.isPending || actionMutation.isPending
  const leaveWarning = useUnsavedChangesWarning(dirty && !busy)
  useDetailSaveShortcut({
    canInvoke: !busy && dirty && (canEditSalesFields || canEditFollowerFields),
    onSave: () => { void saveFields() },
  })

  const preferredImageTab = productionPreferredImageTab({ needsFiles: task.needsFiles, primaryAction: task.primaryAction })
  const appliedImageTab = useRef<ProductionImageTab | null>(null)
  useEffect(() => {
    if (!detail) return
    const nextTab = nextProductionImageTab(appliedImageTab.current, preferredImageTab)
    if (!nextTab) return
    appliedImageTab.current = nextTab
    setImageTab(nextTab)
  }, [detail, preferredImageTab])

  const refreshDetail = async () => {
    setActionRefreshing(true)
    try {
      const result = await detailQuery.refetch()
      if (result.error) throw result.error
      return result.data ?? null
    } finally {
      setActionRefreshing(false)
    }
  }

  const saveFields = async (showToast = true) => {
    if (!orderId || !detail || detail.voided || !dirty) return false
    try {
      const body = new FormData()
      body.append('payload', JSON.stringify({
        ...(canEditSalesFields ? { sku, productionRequirements } : {}),
        ...(canEditFollowerFields ? { followerSku, followerRequirements } : {}),
      }))
      for (const file of cadFiles) body.append('cadImages', file)
      for (const file of sampleFiles) body.append('sampleImages', file)
      for (const file of moldFiles) body.append('moldImages', file)
      await saveMutation.mutateAsync(body)
      queryClient.setQueryData<ProductionDetail>(['production-order-detail', orderId], (current) => current ? {
        ...current,
        ...(canEditSalesFields ? { sku, productionRequirements } : {}),
        ...(canEditFollowerFields ? { payload: { ...(current.payload && typeof current.payload === 'object' && !Array.isArray(current.payload) ? current.payload as Record<string, unknown> : {}), followerSku, followerRequirements } } : {}),
      } : current)
      setCadFiles([])
      setSampleFiles([])
      setMoldFiles([])
      setActionError(null)
      try {
        await refreshDetail()
      } catch {
        setActionError('资料已保存，但刷新详情失败，请点击重试。')
      }
      if (showToast) notify('success', '资料已保存', '生产单资料已保存。')
      return true
    } catch (cause) {
      setActionError(readableApiError(cause, '保存失败，请稍后重试。'))
      return false
    }
  }

  const focusFollowerField = (field: 'followerSku' | 'followerRequirements') => {
    const target = document.querySelector<HTMLElement>(`#production-product-info [aria-label="${field === 'followerSku' ? '跟单 SKU' : '生产要求（跟单填写）'}"]`)
    target?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) target.focus({ preventScroll: true })
  }

  const runAction = async (body: Record<string, unknown>, extraHeaders?: HeadersInit) => {
    if (!orderId) return false
    if (body.action === 'confirm_supplier') {
      if (!followerSku.trim()) {
        const message = '请填写跟单 SKU。'
        setActionError(message)
        notify('failure', '操作失败', message)
        focusFollowerField('followerSku')
        return false
      }
      if (!followerRequirements.trim()) {
        const message = '请填写跟单生产要求。'
        setActionError(message)
        notify('failure', '操作失败', message)
        focusFollowerField('followerRequirements')
        return false
      }
    }
    if (dirty && !(await saveFields(false))) return false
    setActionError(null)
    try {
      await actionMutation.mutateAsync({ body, extraHeaders })
      setCommentsRefreshKey((value) => value + 1)
      try {
        await refreshDetail()
      } catch {
        setActionError('操作已提交，但刷新详情失败，请点击重试。')
      }
      notify('success', '操作已提交', '生产单状态已更新。')
      return true
    } catch (cause) {
      const message = readableApiError(cause, '操作失败，请稍后重试。')
      setActionError(message)
      notify('failure', '操作失败', message)
      return false
    }
  }

  if (!orderId) return <div className="flex min-h-64 flex-col items-center justify-center gap-3 rounded-panel border border-border bg-surface p-6 text-center text-sm text-muted"><p>找不到生产单。</p><UiButton icon={ArrowLeft} onClick={() => navigate(workspaceListReturnPath(location.state, '/production-orders'))}>返回列表</UiButton></div>
  const locked = busy || Boolean(detail?.voided)
  const allowed = new Set(detail?.actions ?? [])
  const cadReady = (detail?.cadImages?.length ?? 0) + cadFiles.length > 0
  const samplePhotoReady = Boolean(detail?.sampleImages?.some(isProductionImageAttachment) || sampleFiles.some(isProductionImageAttachment))
  const sampleVideoReady = Boolean(detail?.sampleImages?.some(isProductionVideoAttachment) || sampleFiles.some(isProductionVideoAttachment))
  const sampleReady = samplePhotoReady && sampleVideoReady
  const submitCad = async () => {
    if (!cadReady) return
    await runAction({ action: 'submit_cad' })
  }
  const submitSamplePhotos = async () => {
    if (!sampleReady) return
    await runAction({ action: 'submit_sample_photos' }, { 'x-aibj-mobile-production': '1' })
  }
  const moldPhotoReady = Boolean(detail?.moldImages?.some(isProductionImageAttachment) || moldFiles.some(isProductionImageAttachment))
  const moldVideoReady = Boolean(detail?.moldImages?.some(isProductionVideoAttachment) || moldFiles.some(isProductionVideoAttachment))
  const moldReady = moldPhotoReady && moldVideoReady
  const submitMoldPhotos = async () => {
    if (!moldReady) return
    await runAction({ action: 'submit_mold_photos' }, { 'x-aibj-mobile-production': '1' })
  }
  const pickCad = (result: string) => {
    setActionError(null)
    if (result === '可生产') {
      void runAction({ action: 'confirm_cad', cadResult: result })
      return
    }
    setReasonOpen({ result })
  }
  const addCad = (files: File[]) => setCadFiles((current) => [...current, ...files])
  const addSample = (files: File[]) => setSampleFiles((current) => [...current, ...files])
  const selectTab = (tab: ProductionImageTab) => {
    setImageTab(tab)
  }
  const action = task.primaryAction && allowed.has(task.primaryAction) ? task.primaryAction : null
  const workflowActions = action && !(['submit_sample_photos', 'submit_mold_photos'].includes(action) && !mobileClient) ? (
    <>
      {action === 'confirm_cad' && (
        <>
          <UiSplitButton
            variant="primary"
            label="可生产"
            menuAriaLabel="确认 CAD 的其他处理"
            disabled={locked}
            onClick={() => pickCad('可生产')}
            items={[{ label: '退回重画', variant: 'warning', onSelect: () => pickCad('重画') }, { label: '申请作废', variant: 'warning', onSelect: () => pickCad('作废') }]}
          />
        </>
      )}
      {action === 'confirm_sample' && <div role="group" aria-label="样品确认操作" className="flex flex-wrap items-center justify-end gap-2">
        {detail?.orderType === '大货'
          ? <UiButton variant="primary" disabled={locked} onClick={() => { void runAction({ action: 'confirm_sample', sampleResult: '入库发货' }) }}>确认入库发货</UiButton>
          : <UiSplitButton
            variant="primary"
            label="入库发货"
            menuAriaLabel="样品确认其他操作"
            disabled={locked}
            onClick={() => { void runAction({ action: 'confirm_sample', sampleResult: '入库发货' }) }}
            items={[
              { label: '确认做大货', onSelect: () => { setBulkQuantity(''); setActionError(null); setBulkQuantityOpen(true) } },
              { label: '重新做', variant: 'warning', onSelect: () => { void runAction({ action: 'confirm_sample', sampleResult: '重新做' }) } },
            ]}
          />}
      </div>}
      {action === 'submit_cad' && <UiButton variant="primary" title={cadReady ? '提交已上传的 CAD 文件' : '还需上传 CAD 文件'} disabled={locked || !cadReady} onClick={() => { void submitCad() }}>提交</UiButton>}
      {action === 'submit_sample_photos' && mobileClient && <UiButton variant="primary" title={sampleReady ? `提交${detail?.orderType === '大货' ? '大货' : '样品'}照片和视频` : `还需${!samplePhotoReady ? '照片' : ''}${!samplePhotoReady && !sampleVideoReady ? '和' : ''}${!sampleVideoReady ? '视频' : ''}`} disabled={locked || !sampleReady} onClick={() => { void submitSamplePhotos() }}>提交</UiButton>}
      {action === 'submit_mold_photos' && mobileClient && <UiButton variant="primary" title={moldReady ? '提交模具照片和视频' : `还需${!moldPhotoReady ? '照片' : ''}${!moldPhotoReady && !moldVideoReady ? '和' : ''}${!moldVideoReady ? '视频' : ''}`} disabled={locked || !moldReady} onClick={() => { void submitMoldPhotos() }}>提交</UiButton>}
      {action === 'confirm_remake' && <><UiButton variant="warning" disabled={locked} onClick={() => { void runAction({ action: 'confirm_remake', remakeResult: '可以重新提供样品' }) }}>可以重新提供样品</UiButton><UiButton variant="danger" disabled={locked} onClick={() => { setActionError(null); setConfirmOpen('remake-return') }}>确认退货</UiButton></>}
      {action === 'confirm_void' && <UiButton variant="danger" disabled={locked} onClick={() => { setActionError(null); setConfirmOpen('void') }}>确认作废</UiButton>}
    </>
  ) : null
  const saveAction = (canEditSalesFields || canEditFollowerFields) && !detail?.voided && dirty ? (
    <UiButton
      icon={Save}
      aria-label="保存资料"
      variant="primary"
      disabled={busy}
      title="有未保存修改"
      onClick={() => { void saveFields() }}
    >
      保存资料{dirty && <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />}
    </UiButton>
  ) : null
  const selectImage = (index: number) => {
    if (imageTab === 'cad') setCadIndex(index)
    else if (imageTab === 'sample') setSampleIndex(index)
    else setImageIndex(index)
  }
  const currentIndex = imageTab === 'cad' ? cadIndex : imageTab === 'sample' ? sampleIndex : imageIndex
  const currentImages = detail ? productionImagesFor(detail, imageTab) : []
  const taskContent = detail && action === 'confirm_supplier'
    ? <ProductionConfirmSupplierDialog busy={locked} actionError={actionError} allowQuantity={detail.sampleResult === '确认做大货'} actionHost={actionHost} onConfirm={async (input) => { await runAction({ action: 'confirm_supplier', ...input }) }} />
    : detail && action === 'confirm_order'
    ? <ProductionConfirmOrderDialog count={1} busy={locked} actionError={actionError} actionHost={actionHost} onConfirm={async (input) => { await runAction({ action: 'confirm_order', ...input }) }} />
    : detail && action === 'submit_cad'
    ? <ProductionTaskUpload label="上传 CAD 文件" accept="image/*,video/*,.pdf,application/pdf" files={cadFiles} disabled={locked} fill={!detail.cadImages?.length} onAdd={addCad} onRemove={(index) => setCadFiles((current) => current.filter((_, item) => item !== index))} />
    : detail && action === 'submit_sample_photos'
      ? <ProductionSampleCapture productLabel={detail.orderType === '大货' ? '大货' : '样品'} attachments={detail.sampleImages ?? []} files={sampleFiles} disabled={locked} onAdd={addSample} onRemove={(index) => setSampleFiles((current) => current.filter((_, item) => item !== index))} />
      : detail && action === 'submit_mold_photos'
        ? <ProductionSampleCapture productLabel="模具" attachments={detail.moldImages ?? []} files={moldFiles} disabled={locked} onAdd={(files) => setMoldFiles((current) => [...current, ...files])} onRemove={(index) => setMoldFiles((current) => current.filter((_, item) => item !== index))} />
      : detail && (action === 'confirm_cad' || action === 'confirm_sample')
        ? <ProductionDetailImagePane detail={detail} imageTab={imageTab} imageIndex={Math.min(currentIndex, Math.max(currentImages.length - 1, 0))} enableCad={action === 'confirm_cad'} enableSample={action === 'confirm_sample'} sampleLabel={detail.orderType === '大货' ? '大货影像' : '样品图'} onSelectTab={selectTab} onSelectImage={selectImage} />
        : null
  const isMobileSampleWorkspace = mobileClient && (action === 'submit_sample_photos' || action === 'submit_mold_photos')
  const WorkflowWorkspace = isMobileSampleWorkspace ? ProductionMobileSampleWorkspace : ProductionWorkflowWorkspace
  const productInfo = detail ? (
    <ProductionDetailProductInfo
      detail={detail}
      sku={sku}
      productionRequirements={productionRequirements}
      followerSku={followerSku}
      followerRequirements={followerRequirements}
      canSalesAct={canEditSalesFields}
      canFollowAct={canEditFollowerFields}
      busy={busy}
      onSkuChange={setSku}
      onProductionRequirementsChange={setProductionRequirements}
      onFollowerSkuChange={setFollowerSku}
      onFollowerRequirementsChange={setFollowerRequirements}
    />
  ) : null

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col items-stretch gap-4 overflow-y-auto xl:h-auto xl:flex-row xl:overflow-hidden">
      {detailQuery.isPending && <>
        <div aria-label="生产流程进度" className="hidden rounded-panel border border-border bg-surface p-4 shadow-panel xl:block xl:h-full xl:w-64">
          <div aria-hidden="true" className="space-y-4 motion-safe:animate-pulse">
            <div className="h-5 w-24 rounded bg-surface-muted" />
            <div className="h-10 rounded bg-surface-muted" />
            <div className="h-10 rounded bg-surface-muted" />
            <div className="h-10 rounded bg-surface-muted" />
            <div className="h-10 rounded bg-surface-muted" />
          </div>
        </div>
        <main aria-label="生产流程工作区" className="flex min-h-[32rem] min-w-0 flex-1 flex-col rounded-panel border border-border bg-surface p-5 shadow-panel">
          <LoadingStatus>正在加载生产单详情...</LoadingStatus>
          <div aria-hidden="true" className="mt-5 space-y-4 motion-safe:animate-pulse">
            <div className="h-10 w-2/3 rounded bg-surface-muted" />
            <div className="h-20 rounded border border-border bg-surface-muted" />
            <div className="h-56 rounded border border-border bg-surface-muted" />
          </div>
        </main>
        <aside aria-label="评论区" className="hidden min-h-[18rem] w-full rounded-panel border border-border bg-surface p-4 shadow-panel xl:block xl:h-full xl:w-[min(22.5rem,32vw)]"><LoadingStatus>正在加载评论...</LoadingStatus><div aria-hidden="true" className="mt-5 space-y-3 motion-safe:animate-pulse"><div className="h-9 rounded bg-surface-muted" /><div className="h-16 rounded bg-surface-muted" /><div className="h-16 rounded bg-surface-muted" /></div></aside>
      </>}
      {!detailQuery.isPending && pageError && !detail && <div role="alert" className="min-w-0 flex-1 self-start rounded-panel border border-danger bg-danger-surface p-5 text-sm text-danger"><p>{pageError}</p><div className="mt-4 flex flex-wrap gap-2"><UiButton icon={RefreshCw} onClick={() => { void detailQuery.refetch() }}>重试</UiButton><UiButton icon={ArrowLeft} onClick={() => navigate(workspaceListReturnPath(location.state, '/production-orders'))}>返回列表</UiButton></div></div>}
      {!detailQuery.isPending && detail && <>
        {!isMobileSampleWorkspace && <ProductionWorkflowProgress steps={productionWorkflowSteps(detail.status, detail.orderType, {
          createMethod: detail.createMethod,
          workflowEntry: productionPayloadText(detail.payload, 'workflowEntry'),
          hasCadImages: Boolean(detail.cadImages?.length),
          cadResult: detail.cadResult,
          sampleResult: detail.sampleResult,
          remakeResult: detail.remakeResult,
          workflowEvents: detail.workflowEvents,
          sourceSkipLaborConfirmation: detail.sourceSkipLaborConfirmation,
          needsMold: Boolean(detail.payload && typeof detail.payload === 'object' && !Array.isArray(detail.payload) && (detail.payload as Record<string, unknown>).needsMold === true),
          needsCadConfirmation: !(detail.payload && typeof detail.payload === 'object' && !Array.isArray(detail.payload) && (detail.payload as Record<string, unknown>).needsCadConfirmation === false),
          skipLaborConfirmation: Boolean(detail.payload && typeof detail.payload === 'object' && !Array.isArray(detail.payload) && (detail.payload as Record<string, unknown>).skipLaborConfirmation === true),
        })} events={detail.workflowEvents} />}
        <WorkflowWorkspace detail={detail} content={taskContent} actions={workflowActions || saveAction || (allowed.has('confirm_order') && action !== 'confirm_order') ? <>{workflowActions}{saveAction}{allowed.has('confirm_order') && action !== 'confirm_order' && <ProductionSupplementaryAssignment busy={locked} error={actionError} onAssign={(handlerId) => runAction({ action: 'confirm_order', handlerId })} />}</> : null} onActionHostReady={setActionHost} error={actionError} details={productInfo} />
      </>}
      {!detailQuery.isPending && detail && (
        <QuoteCommentPanel
          recordId={detail.id}
          canEdit={!detail.voided}
          canMarkQuoterComment={false}
          endpointPrefix="/api/production-workspace"
          refreshKey={commentsRefreshKey}
          remark={detail.remark}
        />
      )}
      {reasonOpen && (
        <ConfirmDialog
          title={reasonOpen.result === '重画' ? '重画' : '作废'}
          message={reasonOpen.result === '重画' ? '请填写重画原因后继续。' : '请填写 CAD 作废原因后继续。'}
          reasonRequired
          reasonLabel="原因"
          busy={locked}
          error={actionError}
          variant="warning"
          onCancel={() => { if (!locked) setReasonOpen(null) }}
          onConfirm={async (reason) => {
            const ok = await runAction({ action: 'confirm_cad', cadResult: reasonOpen.result, reason })
            if (ok) setReasonOpen(null)
          }}
        />
      )}
      {confirmOpen === 'remake-return' && (
        <ConfirmDialog
          title="确认退货"
          message="确认后该生产单将作废并结束流程，请填写退货原因。"
          confirmLabel="确认退货"
          reasonRequired
          reasonLabel="退货原因"
          busy={locked}
          error={actionError}
          variant="danger"
          onCancel={() => { if (!locked) setConfirmOpen(null) }}
          onConfirm={async (reason) => {
            const ok = await runAction({ action: 'confirm_remake', remakeResult: '确认退货', reason })
            if (ok) setConfirmOpen(null)
          }}
        />
      )}
      {confirmOpen === 'void' && (
        <ConfirmDialog
          title="确认作废"
          message="确认后该生产单将作废，流程不再继续。"
          confirmLabel="确认作废"
          busy={locked}
          error={actionError}
          variant="danger"
          onCancel={() => { if (!locked) setConfirmOpen(null) }}
          onConfirm={async () => {
            const ok = await runAction({ action: 'confirm_void' })
            if (ok) setConfirmOpen(null)
          }}
        />
      )}
      {bulkQuantityOpen && <ProductionBulkQuantityDialog
        value={bulkQuantity}
        busy={locked}
        error={actionError}
        onChange={setBulkQuantity}
        onCancel={() => { if (!locked) setBulkQuantityOpen(false) }}
        onConfirm={async () => {
          const quantity = Number(bulkQuantity)
          if (!Number.isSafeInteger(quantity) || quantity <= 0) return
          const ok = await runAction({ action: 'confirm_sample', sampleResult: '确认做大货', orderQuantity: quantity })
          if (ok) setBulkQuantityOpen(false)
        }}
      />}
      {leaveWarning && <ConfirmDialog title="有未保存的修改" message={leaveWarning.message} confirmLabel="离开页面" variant="danger" onCancel={leaveWarning.reset} onConfirm={leaveWarning.proceed} />}
    </section>
  )
}

export default ProductionDetailPage
