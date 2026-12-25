import { UnsavedChangesDialog } from './UnsavedChangesDialog'
import { LoadingStatus } from './LoadingStatus'
import { useProductionPurchaserRefresh } from './useSupplierRosterChanges'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, RefreshCw, Save } from 'lucide-react'
import { useDetailSaveShortcut } from './detailSaveShortcut'
import { useLocation, useNavigate } from 'react-router'
import { RequestConnectionError, RequestTimeoutError, requestJson } from './apiClient'
import { ProductionConfirmOrderDialog } from './ProductionConfirmOrderDialog'
import { ProductionAssignmentDetails } from './ProductionAssignmentDetails'
import { assignmentWorkflowValues } from './productionAssignmentValues'
import { useProductionAssignmentDetails } from './useProductionAssignmentDetails'
import { ProductionSupplementaryAssignment } from './ProductionSupplementaryAssignment'
import { ProductionSupplierStep } from './ProductionSupplierStep'
import { ProductionDetailActions } from './ProductionDetailActions'
import { ProductionStateChangeHistory } from './ProductionStateChangeHistory'
import { productionStatusDisplayLabel } from '../../shared/production-workspace-views'
import { ProductionMoldConfirmation } from './ProductionMoldConfirmation'
import { ProductionDetailCadUpload } from './ProductionDetailCadUpload'
import { productionFollowerFieldsEditableBeforeLabor } from '../../shared/production-field-editing'
import { productionPayloadBoolean } from '../../shared/production-payload-values'
import { ProductionDetailImagePane } from './ProductionDetailImagePane'
import { ProductionImageCompare } from './ProductionImageCompare'
import { ProductionDetailProductInfo } from './ProductionDetailProductInfo'
import { ProductionDetailSection } from './ProductionDetailSection'
import { ProductionSampleCapture } from './ProductionSampleCapture'
import { ProductionWorkflowWorkspace } from './ProductionWorkflowWorkspace'
import { ProductionDetailWorkflowProgress, ProductionWorkflowPreviewProvider } from './ProductionWorkflowPreviewScope'
import { ProductionMobileSampleWorkspace } from './ProductionMobileSampleWorkspace'
import { QuoteCommentPanel } from './QuoteCommentPanel'
import { useUnsavedChangesWarning } from './useUnsavedChangesWarning'
import { nextProductionImageTab, productionImagesFor, productionPreferredImageTab, type ProductionImageTab } from './productionImageTabs'
import { productionCurrentTask } from '../../shared/production-current-task'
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

import { shouldCanonicalizeDetailId } from './detailRecordId'
import { useProductionDetailAttachments } from './useProductionDetailAttachments'
import { productionFinalConfirmationImagesError } from './productionFinalConfirmationImages'
import { ProductionScopedFields, type ProductionScopedFieldsHandle } from './ProductionScopedFields'
import { SrmDeliveryProgressCard } from './SrmDeliveryProgressCard'

export function ProductionDetailPage({
  recordId,
  embedded = false,
  onRecordIdChange,
  onSkuChange,
  onDirtyChange,
  onCloseEmbedded,
  toolsHost,
  onBusyChange,
  onSaved,
  canSalesAct = false,
  canFollowAct = false,
  canCloseAct = false,
  canComment = false,
  canEditFields = false,
}: {
  recordId?: string
  embedded?: boolean
  onRecordIdChange?: (recordId: string | null) => void
  onSkuChange?: (sku: string | null) => void
  onDirtyChange?: (dirty: boolean) => void
  onCloseEmbedded?: () => void
  toolsHost?: HTMLElement | null
  onBusyChange?: (busy: boolean) => void
  onSaved?: () => void
  canSalesAct?: boolean
  canFollowAct?: boolean
  canCloseAct?: boolean
  canComment?: boolean
  canEditFields?: boolean
}) {
  const navigate = useNavigate()
  const location = useLocation()
  const queryClient = useQueryClient()
  const [actionHost, setActionHost] = useState<HTMLDivElement | null>(null)
  const notify = useOperationNotify()
  const orderId = recordId ?? getProductionDetailId(location.pathname)
  useProductionPurchaserRefresh(orderId)
  const draftOrderId = useRef<string | null>(null)
  const [actionRefreshing, setActionRefreshing] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const actionInFlight = useRef(false)
  const pendingUploadMutation = useRef<{ signature: string; id: string } | null>(null)
  const scopedFields = useRef<ProductionScopedFieldsHandle>(null)
  const [sku, setSku] = useState('')
  const [productionRequirements, setProductionRequirements] = useState('')
  const [followerSku, setFollowerSku] = useState('')
  const [followerRequirements, setFollowerRequirements] = useState('')
  const [supplierDetailsDirty, setSupplierDetailsDirty] = useState(false)
  const [scopedState, setScopedState] = useState({ dirty: false, busy: false })
  const attachments = useProductionDetailAttachments(orderId)
  const { cadFiles, setCadFiles, sampleFiles, setSampleFiles, moldFiles, setMoldFiles, finalFiles, setFinalFiles } = attachments
  const [commentsRefreshKey, setCommentsRefreshKey] = useState(0)
  const [imageTab, setImageTab] = useState<ProductionImageTab>('product')
  const [imageIndex, setImageIndex] = useState(0)
  const [cadIndex, setCadIndex] = useState(0)
  const [sampleIndex, setSampleIndex] = useState(0)
  const detailQuery = useQuery<ProductionDetail, unknown>({
    queryKey: ['production-order-detail', orderId],
    enabled: Boolean(orderId),
    queryFn: () => requestJson<ProductionDetail>(`/api/production-workspace/${encodeURIComponent(orderId!)}`),
  })
  const saveMutation = useMutation({
    mutationFn: (body: FormData) => requestJson(`/api/production-workspace/${encodeURIComponent(orderId!)}`, { method: 'PATCH', body }),
  })
  const actionMutation = useMutation({
    mutationFn: ({ body, extraHeaders, files }: { body: Record<string, unknown>; extraHeaders?: HeadersInit; files?: File[] }) => {
      const endpoint = `/api/production-workspace/${encodeURIComponent(orderId!)}/${body.action === 'save_assignment_draft' ? 'assignment-draft' : 'actions'}`
      if (files?.length) {
        const form = new FormData()
        form.append('payload', JSON.stringify(body))
        for (const file of files) form.append('confirmationImages', file)
        return requestJson<{ deleted?: boolean }>(endpoint, { method: 'POST', headers: extraHeaders, body: form })
      }
      return requestJson<{ deleted?: boolean }>(endpoint, {
        method: body.action === 'save_assignment_draft' ? 'PATCH' : 'POST',
        headers: { 'content-type': 'application/json', ...extraHeaders },
        body: JSON.stringify(body),
      })
    },
  })
  const detail = useMemo(() => !detailQuery.data ? null : canSalesAct || canFollowAct || canCloseAct || canEditFields ? detailQuery.data : { ...detailQuery.data, workspaceEditor: false, canEditSalesFields: false, canEditFollowerFields: false, canEditAcrossWorkflow: false, canEditMabangOrder: false, actions: [] }, [detailQuery.data, canSalesAct, canFollowAct, canCloseAct, canEditFields])
  const pageError = detailQuery.error && (embedded || !isDetailUnavailableError(detailQuery.error))
    ? readableApiError(detailQuery.error, DETAIL_UNAVAILABLE_MESSAGE)
    : null
  const canEditSalesFields = !detail?.workspaceEditor && (canSalesAct || canFollowAct) && (detail?.canEditSalesFields ?? canSalesAct)
  const canEditFollowerFields = !detail?.workspaceEditor && (canSalesAct || canFollowAct) && (detail?.canEditFollowerFields ?? canFollowAct)
  const canSaveLegacyFields = canEditSalesFields || canEditFollowerFields || Boolean(detail?.workspaceEditor && (canSalesAct || canFollowAct))
  useEffect(() => { if (detail?.designSourceSync) { setFollowerSku(sku); setFollowerRequirements(productionRequirements) } }, [detail?.designSourceSync, sku, productionRequirements])
  const assignmentDraft = useProductionAssignmentDetails(detail, canEditSalesFields && Boolean(detail?.canEditAcrossWorkflow || detail?.status === '待指派跟单员'))
  const mobileClient = useMemo(() => typeof navigator !== 'undefined' && isMobileProductionClient(navigator.userAgent, navigator.platform, navigator.maxTouchPoints), [])

  useEffect(() => {
    if (!embedded && detailQuery.error && isDetailUnavailableError(detailQuery.error)) {
      navigate(workspaceListReturnPath(location.state, '/production-orders'), { replace: true })
    }
  }, [detailQuery.error, embedded, location.state, navigate])

  useEffect(() => {
    draftOrderId.current = null
    pendingUploadMutation.current = null
    setActionError(null)
    setSku('')
    setProductionRequirements('')
    setFollowerSku('')
    setFollowerRequirements('')
    setImageIndex(0)
    setCadIndex(0)
    setSampleIndex(0)
  }, [orderId])

  useEffect(() => {
    if (!detail || !orderId || draftOrderId.current === orderId) return
    draftOrderId.current = orderId
    setSku(detail.sku || '')
    setProductionRequirements(detail.productionRequirements || '')
    setFollowerSku(detail.followerSkuVisible === false ? '' : productionPayloadText(detail.payload, 'followerSku'))
    setFollowerRequirements(productionPayloadText(detail.payload, 'followerRequirements'))
    setImageIndex(0)
    setCadIndex(0)
    setSampleIndex(0)
  }, [detail, orderId])

  useEffect(() => {
    if (!detail) return
    onRecordIdChange?.(detail.businessId ?? detail.feishuRecordId ?? detail.id)
    const displaySku = (detail.followerSkuVisible === false ? '' : productionPayloadText(detail.payload, 'followerSku')) || detail.sku || ''
    onSkuChange?.(displaySku.trim() || null)
    if (!embedded && detail.businessId && shouldCanonicalizeDetailId(orderId, detail.businessId)) navigate(`/production-orders/${detail.businessId}`, { replace: true, state: location.state })
  }, [detail, embedded, orderId, navigate, location.state, onRecordIdChange, onSkuChange])

  const needsProductImages = detail ? detail.needsProductImages !== false && productionPayloadBoolean(detail.payload, 'needsProductImages') !== false : true
  const task = useMemo(
    () => productionCurrentTask({ status: detail?.status, orderType: detail?.orderType, needsProductImages, canSales: canSalesAct || canEditSalesFields, canFollow: canFollowAct || canEditFollowerFields }),
    [canFollowAct, canSalesAct, canEditSalesFields, canEditFollowerFields, detail?.orderType, detail?.status, needsProductImages],
  )

  const dirty = Boolean(detail && (!detail.voided || detail.canEditAcrossWorkflow) && (
    attachments.dirty
    || !detail.workspaceEditor && (sku !== (detail.sku || '')
    || productionRequirements !== (detail.productionRequirements || '')
    || followerSku !== productionPayloadText(detail.payload, 'followerSku')
    || followerRequirements !== productionPayloadText(detail.payload, 'followerRequirements')
    || assignmentDraft.dirty)
  ))
  const busy = actionRefreshing || saveMutation.isPending || actionMutation.isPending
  const productionDirty = (dirty || supplierDetailsDirty) && !busy
  const scopedDirty = Boolean(detail?.workspaceEditor && scopedState.dirty)
  const saving = busy || Boolean(detail?.workspaceEditor && scopedState.busy)
  useEffect(() => { onDirtyChange?.(productionDirty || scopedDirty) }, [productionDirty, scopedDirty, onDirtyChange])
  useEffect(() => { onBusyChange?.(saving) }, [saving, onBusyChange])
  const leaveWarning = useUnsavedChangesWarning(productionDirty)
  useDetailSaveShortcut({
    canInvoke: !busy && dirty && canSaveLegacyFields,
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
    onSaved?.()
    try {
      const result = await detailQuery.refetch()
      if (result.error) throw result.error
      return result.data ?? null
    } finally {
      setActionRefreshing(false)
    }
  }

  const saveFields = async (showToast = true) => {
    if (!(canSalesAct || canFollowAct) || !orderId || !detail || (detail.voided && !detail.canEditAcrossWorkflow) || !dirty) return false
    if (assignmentDraft.dirty && !assignmentDraft.validate()) return false
    const pendingFiles = [
      ...cadFiles.map((file) => ['cadImages', file] as const),
      ...sampleFiles.map((file) => ['sampleImages', file] as const),
      ...moldFiles.map((file) => ['moldImages', file] as const),
      ...finalFiles.map((file) => ['finalConfirmationImages', file] as const),
      ...(['productImages', 'customerLogos', 'dxfFiles'] as const).flatMap((slot) => assignmentDraft.files[slot].map((file) => [slot, file] as const)),
    ]
    const uploadMutation = pendingFiles.some(([slot]) => slot === 'sampleImages' || slot === 'moldImages')
      ? (() => {
        const signature = JSON.stringify({
          fields: { sku, productionRequirements, followerSku, followerRequirements, assignment: assignmentDraft.values },
          files: pendingFiles.map(([slot, file]) => [slot, file.name, file.type, file.size, file.lastModified]),
        })
        if (!pendingUploadMutation.current || pendingUploadMutation.current.signature !== signature) {
          const id = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(16).slice(2)}`
          pendingUploadMutation.current = { signature, id }
        }
        return pendingUploadMutation.current.id
      })()
      : undefined
    try {
      const body = new FormData()
      body.append('payload', JSON.stringify({
        ...(canEditSalesFields ? { sku, productionRequirements } : {}),
        ...(canEditFollowerFields && !detail.designSourceSync ? { followerSku, followerRequirements } : {}),
        ...(assignmentDraft.dirty ? assignmentDraft.values : {}),
        ...(uploadMutation ? { attachmentMutationId: uploadMutation } : {}),
      }))
      attachments.appendTo(body)
      if (assignmentDraft.dirty) assignmentDraft.appendFiles(body)
      await saveMutation.mutateAsync(body)
      if (assignmentDraft.dirty) assignmentDraft.markSaved()
      queryClient.setQueryData<ProductionDetail>(['production-order-detail', orderId], (current) => current ? {
        ...current,
        ...(canEditSalesFields ? { sku, productionRequirements } : {}),
        ...(canEditFollowerFields ? { payload: { ...(current.payload && typeof current.payload === 'object' && !Array.isArray(current.payload) ? current.payload as Record<string, unknown> : {}), followerSku, followerRequirements } } : {}),
      } : current)
      attachments.reset()
      pendingUploadMutation.current = null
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

  const runAction = async (body: Record<string, unknown>, extraHeaders?: HeadersInit, files?: File[]) => {
    if (!(canSalesAct || canFollowAct || canCloseAct) || actionInFlight.current) return false
    actionInFlight.current = true
    try {
      if (!orderId) return false
      const stateChangeAction = ['void', 'confirm_void', 'request_pause', 'confirm_pause', 'request_resume', 'confirm_resume'].includes(String(body.action))
      if (!stateChangeAction && scopedFields.current && !await scopedFields.current.save()) return false
      let savedBeforeValidation = false
      if (body.action === 'confirm_supplier') {
        if (detail?.designSourceSync && dirty) {
          if (!(await saveFields(false))) return false
          savedBeforeValidation = true
        }
        let latest: ProductionDetail
        setActionRefreshing(true)
        try { latest = await requestJson<ProductionDetail>(`/api/production-workspace/${encodeURIComponent(orderId)}`) }
        catch (cause) { setActionError(readableApiError(cause, '读取最新生产资料失败，请重试。')); return false }
        finally { setActionRefreshing(false) }
        const currentFollowerSku = detail?.workspaceEditor ? productionPayloadText(latest.payload, 'followerSku') : followerSku
        const currentFollowerRequirements = detail?.workspaceEditor ? productionPayloadText(latest.payload, 'followerRequirements') : followerRequirements
        if (!currentFollowerSku.trim()) {
          const message = detail?.designSourceSync ? '请填写业务 SKU，保存后将自动同步跟单 SKU。' : '请填写跟单 SKU。'
          setActionError(message)
          notify('failure', '操作失败', message)
          focusFollowerField('followerSku')
          return false
        }
        if (!currentFollowerRequirements.trim()) {
          const message = detail?.designSourceSync ? '请填写业务生产要求，保存后将自动同步跟单生产要求。' : '请填写跟单生产要求。'
          setActionError(message)
          notify('failure', '操作失败', message)
          focusFollowerField('followerRequirements')
          return false
        }
        const imageError = productionFinalConfirmationImagesError(latest.finalConfirmationImages ?? [], finalFiles, latest.finalConfirmationFromCad || latest.designSourceSync)
        if (imageError) { setActionError(imageError); notify('failure', '操作失败', imageError); return false }
      }
      if (!stateChangeAction && dirty && !savedBeforeValidation && !(await saveFields(false))) return false
      setActionError(null)
      try {
        const result = await actionMutation.mutateAsync({ body, extraHeaders, files })
        if (stateChangeAction && detail) {
          setSku(detail.sku || '')
          setProductionRequirements(detail.productionRequirements || '')
          setFollowerSku(productionPayloadText(detail.payload, 'followerSku'))
          setFollowerRequirements(productionPayloadText(detail.payload, 'followerRequirements'))
          attachments.reset()
        }
        if (result.deleted) {
          queryClient.setQueryData(['production-order-detail', orderId], null)
          if (embedded) onCloseEmbedded?.()
          else await navigate(workspaceListReturnPath(location.state, '/production-orders'), { replace: true })
          notify('success', '作废已完成', '生产单已转入「已作废」视图。')
          return true
        }
        setCommentsRefreshKey((value) => value + 1)
        try {
          await refreshDetail()
        } catch {
          setActionError('操作已提交，但刷新详情失败，请点击重试。')
        }
        notify('success', body.action === 'save_assignment_draft' ? '资料已保存' : '操作已提交', body.action === 'save_assignment_draft' ? '资料已保存，当前环节保持不变，可返回列表批量提交。' : '生产单状态已更新。')
        return true
      } catch (cause) {
        const message = readableApiError(cause, '操作失败，请稍后重试。')
        setActionError(message)
        notify('failure', '操作失败', message)
        return false
      }
    } finally { actionInFlight.current = false }
  }

  if (!orderId) return <div className="flex min-h-64 flex-col items-center justify-center gap-3 rounded-panel border border-border bg-surface p-6 text-center text-sm text-muted"><p>找不到生产单。</p><UiButton icon={ArrowLeft} onClick={() => embedded ? onCloseEmbedded?.() : navigate(workspaceListReturnPath(location.state, '/production-orders'))}>{embedded ? '返回单据关系' : '返回列表'}</UiButton></div>
  const locked = busy || Boolean(detail?.voided)
  const allowed = new Set((canSalesAct || canFollowAct || canCloseAct) ? detail?.actions ?? [] : [])
  const cadReady = (detail?.cadImages?.length ?? 0) + cadFiles.length > 0
  const samplePhotoReady = Boolean(detail?.sampleImages?.some(isProductionImageAttachment) || sampleFiles.some(isProductionImageAttachment))
  const sampleVideoReady = Boolean(detail?.sampleImages?.some(isProductionVideoAttachment) || sampleFiles.some(isProductionVideoAttachment))
  const moldPhotoReady = Boolean(detail?.moldImages?.some(isProductionImageAttachment) || moldFiles.some(isProductionImageAttachment))
  const moldVideoReady = Boolean(detail?.moldImages?.some(isProductionVideoAttachment) || moldFiles.some(isProductionVideoAttachment))
  const addCad = (files: File[]) => setCadFiles((current) => [...current, ...files])
  const addSample = (files: File[]) => setSampleFiles((current) => [...current, ...files])
  const selectTab = (tab: ProductionImageTab) => {
    setImageTab(tab)
  }
  const action = task.primaryAction && allowed.has(task.primaryAction) ? task.primaryAction : null
  const canRestoreRemake = detail?.voided && allowed.has('confirm_remake')
  const cadUpload = detail && !detail.workspaceEditor && canEditFollowerFields && (detail.canEditAcrossWorkflow || (!detail.voided && !detail.complete && productionFollowerFieldsEditableBeforeLabor(detail.status)))
    ? <ProductionDetailCadUpload files={cadFiles} disabled={busy || (detail.voided && !detail.canEditAcrossWorkflow)} hasSavedFiles={Boolean(detail.cadImages?.length)} onAdd={addCad} onRemove={(index) => setCadFiles((current) => current.filter((_, item) => item !== index))} /> : null
  const closeReviewNotice = detail?.canReviewCloseInFeishu ? (
    <p className="rounded-control border border-warning-border bg-warning-surface p-3 text-sm text-warning">
      该生产单的结单申请已发送到你的飞书，请在审核卡片中点击「通过结单」或「拒绝结单」。
    </p>
  ) : null
  const mobileOnlyAction = action === 'submit_mold_photos' || (action === 'submit_sample_photos' && needsProductImages)
  const hasStateChangeAction = allowed.has('void') || allowed.has('confirm_void') || allowed.has('request_pause') || allowed.has('confirm_pause') || allowed.has('request_resume') || allowed.has('confirm_resume')
  const workflowActions = detail && (canRestoreRemake || hasStateChangeAction || allowed.has('withdraw_submission') || allowed.has('request_close') || (action && !(mobileOnlyAction && !mobileClient))) ? (
    <ProductionDetailActions key={orderId} detail={detail} action={canRestoreRemake ? 'confirm_remake' : action} locked={canRestoreRemake ? busy : locked} error={actionError} mobileClient={mobileClient} hasUnsavedChanges={dirty}
      ready={{ cad: cadReady, samplePhoto: samplePhotoReady, sampleVideo: sampleVideoReady, moldPhoto: moldPhotoReady, moldVideo: moldVideoReady }}
      onAction={runAction} onOpen={() => setActionError(null)} />
  ) : null
  const isPausedState = detail?.pauseStatus === '待确认暂停' || detail?.pauseStatus === '已暂停' || detail?.pauseStatus === '待确认启用'
  const pauseNotice = detail && (isPausedState || detail.status === '待确认作废') ? (
    <div role="status" className={`rounded-control border p-3 text-sm leading-6 ${detail.status === '待确认作废' ? 'border-danger-border bg-danger-surface text-danger' : 'border-warning-border bg-warning-surface text-warning'}`}>
      <p className="font-semibold">
        {detail.status === '待确认作废'
          ? '当前生产单已发起作废，等待跟单联系供应商并上传供应商确认截图后完成作废。'
          : detail.pauseStatus === '待确认暂停'
            ? '当前生产单已发起暂停生产（原流程推进已锁定），等待跟单联系供应商并上传供应商确认截图。'
            : detail.pauseStatus === '已暂停'
              ? '当前生产单已暂停生产，原流程推进已锁定；业务员可发起「启用生产」或「作废生产单」。'
              : '当前生产单已发起启用生产，等待跟单联系供应商并上传供应商确认截图后恢复原生产环节。'}
      </p>
      {detail.underlyingWorkflowStatus && detail.status !== '待确认作废' && (
        <p className="mt-1 text-xs opacity-90">
          暂停前原环节：{productionStatusDisplayLabel(detail.underlyingWorkflowStatus, detail.orderType, detail.laborStatus)}
          {detail.pauseRequestNote ? ` · 业务说明：${detail.pauseRequestNote}` : ''}
        </p>
      )}
    </div>
  ) : null
  const saveAction = canSaveLegacyFields && (!detail?.voided || detail.canEditAcrossWorkflow) && dirty ? (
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
  const uploadState = saveMutation.isPending
    ? 'uploading'
    : saveMutation.error instanceof RequestTimeoutError || saveMutation.error instanceof RequestConnectionError
      ? 'uncertain'
      : saveMutation.isError ? 'failed' : 'pending'
  const taskContent = detail && action === 'confirm_supplier'
    ? <ProductionSupplierStep detail={detail} canEditSalesFields={canEditSalesFields} beforeSave={async () => !dirty || await saveFields(false)} onRefresh={refreshDetail} onDirtyChange={setSupplierDetailsDirty} busy={locked} actionError={actionError} finalImages={{ images: detail.finalConfirmationImages ?? [], files: finalFiles, onFiles: setFinalFiles }} allowQuantity={detail.sampleResult === '确认做大货'} actionHost={actionHost} onConfirm={async (input) => { await runAction({ action: 'confirm_supplier', ...input }) }} />
    : detail && action === 'confirm_order'
    ? <ProductionConfirmOrderDialog key={detail.id} count={1} busy={locked} actionError={actionError} actionHost={actionHost} renderFields={canEditSalesFields ? (fields) => <ProductionAssignmentDetails draft={assignmentDraft} detail={detail} busy={locked} fields={fields} sku={sku} onSkuChange={setSku} productionRequirements={productionRequirements} onProductionRequirementsChange={setProductionRequirements} /> : undefined} initialValues={{ orderType: detail.orderType, urgency: detail.urgency, orderQuantity: productionPayloadText(detail.payload, 'orderQuantity') || undefined, handlerId: detail.handler?.unionId, ...assignmentWorkflowValues(detail.payload) }} deferredWorkflowChoices={productionPayloadBoolean(detail.payload, 'workflowChoicesDeferred') === true} onSaveDraft={canEditSalesFields ? async (input) => { await runAction({ action: 'save_assignment_draft', ...input }) } : undefined} onConfirm={async (input) => { await runAction({ action: 'confirm_order', ...input }) }} />
    : detail && action === 'submit_cad'
    ? cadUpload
    : detail && action === 'submit_sample_photos'
      ? needsProductImages
        ? <ProductionDetailSection title={detail.orderType === '大货' ? '大货影像' : '样品影像'}><ProductionSampleCapture productLabel={detail.orderType === '大货' ? '大货' : '样品'} attachments={detail.sampleImages ?? []} files={sampleFiles} disabled={locked} uploadState={uploadState} onRetry={() => { void runAction({ action: 'submit_sample_photos' }, { 'x-aibj-mobile-production': '1' }) }} onAdd={addSample} onRemove={(index) => setSampleFiles((current) => current.filter((_, item) => item !== index))} /></ProductionDetailSection>
        : <ProductionDetailSection title="直接入库（无需产品影像）"><p className="text-sm leading-6 text-text">无需提交产品影像，将直接入库。货品就绪后点击「直接入库」，确认提交后将直接入库发货并完成生产单，无需再经业务确认。</p></ProductionDetailSection>
      : detail && action === 'submit_mold_photos'
        ? <ProductionDetailSection title="版种影像"><ProductionSampleCapture productLabel="版种" attachments={detail.moldImages ?? []} files={moldFiles} disabled={locked} uploadState={uploadState} onRetry={() => { void runAction({ action: 'submit_mold_photos' }, { 'x-aibj-mobile-production': '1' }) }} onAdd={(files) => setMoldFiles((current) => [...current, ...files])} onRemove={(index) => setMoldFiles((current) => current.filter((_, item) => item !== index))} /></ProductionDetailSection>
      : detail && action === 'confirm_mold'
        ? <ProductionMoldConfirmation detail={detail} />
      : detail && (action === 'confirm_cad' || action === 'confirm_sample')
        ? <ProductionDetailSection title={action === 'confirm_cad' ? 'CAD图确认' : (detail.orderType === '大货' ? '大货影像确认' : '样品图确认')}><ProductionDetailImagePane detail={detail} imageTab={imageTab} imageIndex={Math.min(currentIndex, Math.max(currentImages.length - 1, 0))} enableCad={action === 'confirm_cad'} enableSample={action === 'confirm_sample'} sampleLabel={detail.orderType === '大货' ? '大货影像' : '样品图'} onSelectTab={selectTab} onSelectImage={selectImage} /></ProductionDetailSection>
        : null
  const isMobileSampleWorkspace = mobileClient && (action === 'submit_sample_photos' || action === 'submit_mold_photos')
  const WorkflowWorkspace = isMobileSampleWorkspace ? ProductionMobileSampleWorkspace : ProductionWorkflowWorkspace
  const productInfo = detail?.workspaceEditor ? <ProductionScopedFields ref={scopedFields} key={detail.id} detail={detail} onSaved={refreshDetail} disabled={busy} onStateChange={setScopedState} /> : detail && !(action === 'confirm_order' && canEditSalesFields) ? (
    <ProductionDetailProductInfo
      detail={detail} businessDraft={assignmentDraft}
      sku={sku}
      productionRequirements={productionRequirements}
      followerSku={followerSku}
      followerRequirements={followerRequirements}
      canSalesAct={canEditSalesFields}
      canFollowAct={canEditFollowerFields && !detail.designSourceSync}
      busy={busy}
      onSkuChange={setSku}
      onProductionRequirementsChange={setProductionRequirements}
      onFollowerSkuChange={setFollowerSku}
      onFollowerRequirementsChange={setFollowerRequirements}
    />
  ) : null

  return (
    <section data-detail-page className="flex min-h-0 min-w-0 flex-1 flex-col items-stretch gap-4 overflow-y-auto xl:h-auto xl:flex-row xl:overflow-hidden">
      {detail && toolsHost && !detailQuery.error && <ProductionImageCompare host={toolsHost} detail={detail} />}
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
        <section aria-label="生产流程工作区" className="flex min-h-[32rem] min-w-0 flex-1 flex-col rounded-panel border border-border bg-surface p-5 shadow-panel">
          <LoadingStatus>正在加载生产单详情...</LoadingStatus>
          <div aria-hidden="true" className="mt-5 space-y-4 motion-safe:animate-pulse">
            <div className="h-10 w-2/3 rounded bg-surface-muted" />
            <div className="h-20 rounded border border-border bg-surface-muted" />
            <div className="h-56 rounded border border-border bg-surface-muted" />
          </div>
        </section>
        <aside aria-label="评论区" className="hidden min-h-[18rem] w-full rounded-panel border border-border bg-surface p-4 shadow-panel xl:block xl:h-full xl:w-[min(22.5rem,32vw)]"><LoadingStatus>正在加载评论...</LoadingStatus><div aria-hidden="true" className="mt-5 space-y-3 motion-safe:animate-pulse"><div className="h-9 rounded bg-surface-muted" /><div className="h-16 rounded bg-surface-muted" /><div className="h-16 rounded bg-surface-muted" /></div></aside>
      </>}
      {!detailQuery.isPending && pageError && !detail && <div role="alert" className="min-w-0 flex-1 self-start rounded-panel border border-danger bg-danger-surface p-5 text-sm text-danger"><p>{pageError}</p><div className="mt-4 flex flex-wrap gap-2"><UiButton icon={RefreshCw} onClick={() => { void detailQuery.refetch() }}>重试</UiButton><UiButton icon={ArrowLeft} onClick={() => embedded ? onCloseEmbedded?.() : navigate(workspaceListReturnPath(location.state, '/production-orders'))}>{embedded ? '返回单据关系' : '返回列表'}</UiButton></div></div>}
      {!detailQuery.isPending && detail && <ProductionWorkflowPreviewProvider key={`${detail.id}:${detail.status}`}>
        {!isMobileSampleWorkspace && <ProductionDetailWorkflowProgress detail={detail} />}
        <WorkflowWorkspace detail={detail} content={<>{pauseNotice}{taskContent}</>} actions={workflowActions || closeReviewNotice || saveAction || (allowed.has('confirm_order') && action !== 'confirm_order') ? <>{workflowActions}{closeReviewNotice}{saveAction}{allowed.has('confirm_order') && action !== 'confirm_order' && <ProductionSupplementaryAssignment busy={locked} error={actionError} onAssign={(handlerId) => runAction({ action: 'confirm_order', handlerId })} />}</> : null} onActionHostReady={setActionHost} error={actionError} details={<>{action !== 'submit_cad' && cadUpload}<ProductionStateChangeHistory changes={detail.stateChanges} orderType={detail.orderType} />{(detail.hasLinkedContract || Boolean(detail.contractExportedAt)) && <SrmDeliveryProgressCard key={`srm-${detail.id}`} endpoint={`/api/production-orders/${encodeURIComponent(detail.id)}/srm-delivery-progress`} />}{productInfo}</>} />
      </ProductionWorkflowPreviewProvider>}
      {!detailQuery.isPending && detail && (
        <QuoteCommentPanel
          recordId={detail.id}
          canEdit={canComment && !detail.voided}
          canMarkQuoterComment={false}
          endpointPrefix="/api/production-workspace"
          refreshKey={commentsRefreshKey}
          remark={detail.remark}
        />
      )}
      {leaveWarning && <UnsavedChangesDialog warning={leaveWarning} />}
    </section>
  )
}

export default ProductionDetailPage
