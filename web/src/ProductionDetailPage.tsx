import { LoadingStatus } from './LoadingStatus'
import { useEffect, useMemo, useState } from 'react'
import { Save } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router'
import { requestJson } from './apiClient'
import { ConfirmDialog } from './ConfirmDialog'
import { ProductionChoiceDialog } from './ProductionChoiceDialog'
import { ProductionConfirmOrderDialog } from './ProductionConfirmOrderDialog'
import { ProductionConfirmSupplierDialog } from './ProductionConfirmSupplierDialog'
import { ProductionTaskUpload } from './ProductionCurrentTask'
import { ProductionDetailImagePane } from './ProductionDetailImagePane'
import { ProductionDetailProductInfo } from './ProductionDetailProductInfo'
import { ProductionSampleCapture } from './ProductionSampleCapture'
import { ProductionWorkflowWorkspace } from './ProductionWorkflowWorkspace'
import { ProductionMobileSampleWorkspace } from './ProductionMobileSampleWorkspace'
import { QuoteCommentPanel } from './QuoteCommentPanel'
import { UiSplitButton } from './UiSplitButton'
import { useUnsavedChangesWarning } from './useUnsavedChangesWarning'
import { productionImagesFor, productionPreferredImageTab, type ProductionImageTab } from './productionImageTabs'
import { productionCurrentTask } from '../../shared/production-current-task'
import { isMobileProductionClient, isProductionImageAttachment, isProductionVideoAttachment } from '../../shared/production-media'
import { readableApiError } from './errorMessages'
import { UiButton } from './UiButton'
import { getProductionDetailId } from './productionDetailRoute'
import { DETAIL_UNAVAILABLE_MESSAGE, isDetailUnavailableError, workspaceListReturnPath } from './workspaceReturnPath'
import {
  productionFollowerHidesRestrictedFields,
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
  const orderId = getProductionDetailId(location.pathname)
  const [detail, setDetail] = useState<ProductionDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [voidOpen, setVoidOpen] = useState(false)
  const [orderOpen, setOrderOpen] = useState(false)
  const [remakeOpen, setRemakeOpen] = useState(false)
  const [supplierOpen, setSupplierOpen] = useState(false)
  const [detailsVisible, setDetailsVisible] = useState(false)
  const [sku, setSku] = useState('')
  const [productionRequirements, setProductionRequirements] = useState('')
  const [followerSku, setFollowerSku] = useState('')
  const [followerRequirements, setFollowerRequirements] = useState('')
  const [cadFiles, setCadFiles] = useState<File[]>([])
  const [sampleFiles, setSampleFiles] = useState<File[]>([])
  const [sampleBulkOpen, setSampleBulkOpen] = useState(false)
  const [commentsRefreshKey, setCommentsRefreshKey] = useState(0)
  const [imageTab, setImageTab] = useState<ProductionImageTab>('product')
  const [imageIndex, setImageIndex] = useState(0)
  const [cadIndex, setCadIndex] = useState(0)
  const [sampleIndex, setSampleIndex] = useState(0)
  const [reasonOpen, setReasonOpen] = useState<{ action: 'confirm_cad'; result: string } | null>(null)
  const canEditSalesFields = detail?.canEditSalesFields ?? canSalesAct
  const canEditFollowerFields = detail?.canEditFollowerFields ?? canFollowAct
  const hideRestricted = productionFollowerHidesRestrictedFields(canEditSalesFields, canEditFollowerFields)
  const mobileClient = typeof navigator !== 'undefined' && isMobileProductionClient(navigator.userAgent, navigator.platform, navigator.maxTouchPoints)

  useEffect(() => {
    if (!orderId) {
      setLoading(false)
      return
    }
    let active = true
    setDetailsVisible(false)
    setDetail(null)
    setError(null)
    setLoading(true)
    void requestJson<ProductionDetail>(`/api/production-workspace/${encodeURIComponent(orderId)}`).then((result) => {
      if (!active) return
      setDetail(result)
      onRecordIdChange(result.feishuRecordId ?? result.id)
      setLoading(false)
    }).catch((cause) => {
      if (!active) return
      if (isDetailUnavailableError(cause)) {
        navigate(workspaceListReturnPath(location.state, '/production-orders'), { replace: true })
        return
      }
      setError(readableApiError(cause, DETAIL_UNAVAILABLE_MESSAGE))
      setLoading(false)
    })
    return () => { active = false }
  }, [location.state, navigate, onRecordIdChange, orderId])

  useEffect(() => {
    if (!detail) return
    setSku(detail.sku || '')
    setProductionRequirements(detail.productionRequirements || '')
    setFollowerSku(productionPayloadText(detail.payload, 'followerSku'))
    setFollowerRequirements(productionPayloadText(detail.payload, 'followerRequirements'))
    setCadFiles([])
    setSampleFiles([])
    setImageIndex(0)
    setCadIndex(0)
    setSampleIndex(0)
    setReasonOpen(null)
  }, [detail])

  const task = useMemo(
    () => productionCurrentTask({ status: detail?.status, canSales: canEditSalesFields, canFollow: canEditFollowerFields }),
    [canEditFollowerFields, canEditSalesFields, detail?.status],
  )

  const dirty = Boolean(detail && !detail.voided && (
    sku !== (detail.sku || '')
    || productionRequirements !== (detail.productionRequirements || '')
    || followerSku !== productionPayloadText(detail.payload, 'followerSku')
    || followerRequirements !== productionPayloadText(detail.payload, 'followerRequirements')
    || cadFiles.length > 0
    || sampleFiles.length > 0
  ))
  const leaveWarning = useUnsavedChangesWarning(dirty && !busy)

  useEffect(() => {
    if (!detail) return
    setImageTab(productionPreferredImageTab({ needsFiles: task.needsFiles, primaryAction: task.primaryAction }))
  }, [detail, task.needsFiles, task.primaryAction])

  const runAction = async (body: Record<string, unknown>, extraHeaders?: HeadersInit) => {
    if (!orderId) return
    setBusy(true)
    try {
      await requestJson(`/api/production-workspace/${encodeURIComponent(orderId)}/actions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...extraHeaders },
        body: JSON.stringify(body),
      })
      setCommentsRefreshKey((value) => value + 1)
      const next = await requestJson<ProductionDetail>(`/api/production-workspace/${encodeURIComponent(orderId)}`)
      setDetail(next)
      setError(null)
      onRecordIdChange(next.feishuRecordId ?? next.id)
    } catch (cause) {
      setError(readableApiError(cause, '操作失败，请稍后重试。'))
    } finally {
      setBusy(false)
    }
  }

  const saveFields = async () => {
    if (!orderId || !detail || detail.voided || !dirty) return false
    setBusy(true)
    try {
      const body = new FormData()
      body.append('payload', JSON.stringify({
        ...(canEditSalesFields ? { sku, productionRequirements } : {}),
        ...(canEditFollowerFields ? { followerSku, followerRequirements } : {}),
      }))
      for (const file of cadFiles) body.append('cadImages', file)
      for (const file of sampleFiles) body.append('sampleImages', file)
      await requestJson(`/api/production-workspace/${encodeURIComponent(orderId)}`, { method: 'PATCH', body })
      const next = await requestJson<ProductionDetail>(`/api/production-workspace/${encodeURIComponent(orderId)}`)
      setDetail(next)
      setCadFiles([])
      setSampleFiles([])
      setError(null)
      onRecordIdChange(next.feishuRecordId ?? next.id)
      return true
    } catch (cause) {
      setError(readableApiError(cause, '保存失败，请稍后重试。'))
      return false
    } finally {
      setBusy(false)
    }
  }

  if (!orderId) return <p className="text-sm text-[#607078]">生产单不存在。</p>
  const locked = busy || Boolean(detail?.voided)
  const allowed = new Set(detail?.actions ?? [])
  const cadReady = (detail?.cadImages?.length ?? 0) + cadFiles.length > 0
  const samplePhotoReady = Boolean(detail?.sampleImages?.some(isProductionImageAttachment) || sampleFiles.some(isProductionImageAttachment))
  const sampleVideoReady = Boolean(detail?.sampleImages?.some(isProductionVideoAttachment) || sampleFiles.some(isProductionVideoAttachment))
  const sampleReady = samplePhotoReady && sampleVideoReady
  const submitCad = async () => {
    if (!cadReady) return
    if (cadFiles.length && !(await saveFields())) return
    await runAction({ action: 'submit_cad' })
  }
  const submitSamplePhotos = async () => {
    if (!sampleReady) return
    if (sampleFiles.length && !(await saveFields())) return
    await runAction({ action: 'submit_sample_photos' }, { 'x-aibj-mobile-production': '1' })
  }
  const pickCad = (result: string) => {
    if (result === '可生产') {
      void runAction({ action: 'confirm_cad', cadResult: result })
      return
    }
    setReasonOpen({ action: 'confirm_cad', result })
  }
  const addCad = (files: File[]) => setCadFiles((current) => [...current, ...files])
  const addSample = (files: File[]) => setSampleFiles((current) => [...current, ...files])
  const selectTab = (tab: ProductionImageTab) => {
    setImageTab(tab)
  }
  const action = task.primaryAction && allowed.has(task.primaryAction) ? task.primaryAction : null
  const workflowActions = action ? (
    <>
      {action === 'confirm_cad' && (
        <>
          <UiSplitButton
            variant="primary"
            label="可生产"
            menuAriaLabel="确认 CAD 的其他处理"
            disabled={locked}
            onClick={() => pickCad('可生产')}
            items={[{ label: '重画', onSelect: () => pickCad('重画') }, { label: '作废', onSelect: () => pickCad('作废') }]}
          />
        </>
      )}
      {action === 'confirm_sample' && (
        <>
          <UiButton variant="primary" disabled={locked} onClick={() => { void runAction({ action: 'confirm_sample', sampleResult: '入库发货' }) }}>入库发货</UiButton>
          <UiButton disabled={locked} onClick={() => setSampleBulkOpen(true)}>确认做大货</UiButton>
          <UiButton disabled={locked} onClick={() => { void runAction({ action: 'confirm_sample', sampleResult: '重新做' }) }}>重新做</UiButton>
        </>
      )}
      {action === 'submit_cad' && <UiButton variant="primary" disabled={locked || !cadReady} onClick={() => { void submitCad() }}>提交</UiButton>}
      {action === 'submit_sample_photos' && mobileClient && <UiButton variant="primary" disabled={locked || !sampleReady} onClick={() => { void submitSamplePhotos() }}>提交样品影像</UiButton>}
      {action === 'confirm_supplier' && <UiButton variant="primary" disabled={locked} onClick={() => setSupplierOpen(true)}>确认供应商</UiButton>}
      {action === 'confirm_order' && <UiButton variant="primary" disabled={locked} onClick={() => setOrderOpen(true)}>指派跟单员</UiButton>}
      {action === 'mark_sample_returned' && <UiButton variant="primary" disabled={locked} onClick={() => { void runAction({ action: 'mark_sample_returned' }) }}>样品已寄回</UiButton>}
      {action === 'confirm_remake' && <UiButton variant="primary" disabled={locked} onClick={() => setRemakeOpen(true)}>重新做判断</UiButton>}
      {action === 'confirm_void' && <UiButton variant="danger" disabled={locked} onClick={() => { void runAction({ action: 'confirm_void' }) }}>确认作废</UiButton>}
    </>
  ) : null
  const canRequestVoid = Boolean(detail && allowed.has('void') && action !== 'confirm_void' && (action || detail.status === '已完成'))
  const saveAction = (canEditSalesFields || canEditFollowerFields) && !detail?.voided ? (
    <UiButton
      icon={Save}
      aria-label="保存资料"
      variant={dirty ? 'primary' : 'secondary'}
      disabled={busy || !dirty}
      title={dirty ? '有未保存修改' : '没有未保存修改'}
      onClick={() => { void saveFields() }}
    >
      保存资料{dirty && <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />}
    </UiButton>
  ) : null
  const stickySaveAction = !detailsVisible && dirty ? saveAction : null
  const workflowActionsWithVoid = canRequestVoid || workflowActions || stickySaveAction ? <>
    {canRequestVoid && <UiButton variant="danger" onClick={() => setVoidOpen(true)} disabled={locked}>申请作废</UiButton>}
    {!action && !canRequestVoid && detail && <span className="mr-auto text-sm text-muted">等待当前负责角色处理后再继续。</span>}
    {stickySaveAction}
    {workflowActions}
  </> : null
  const currentIndex = imageTab === 'cad' ? cadIndex : imageTab === 'sample' ? sampleIndex : imageIndex
  const currentImages = detail ? productionImagesFor(detail, imageTab) : []
  const taskContent = detail && action === 'submit_cad'
    ? <ProductionTaskUpload label="上传 CAD 文件" accept="image/*,video/*,.pdf,application/pdf" files={cadFiles} disabled={locked} fill={!detail.cadImages?.length} onAdd={addCad} onRemove={(index) => setCadFiles((current) => current.filter((_, item) => item !== index))} />
    : detail && action === 'submit_sample_photos'
      ? <ProductionSampleCapture attachments={detail.sampleImages ?? []} files={sampleFiles} disabled={locked} onAdd={addSample} onRemove={(index) => setSampleFiles((current) => current.filter((_, item) => item !== index))} />
      : detail && (action === 'confirm_cad' || action === 'confirm_sample')
        ? <ProductionDetailImagePane detail={detail} imageTab={imageTab} imageIndex={Math.min(currentIndex, Math.max(currentImages.length - 1, 0))} enableCad={action === 'confirm_cad'} enableSample={action === 'confirm_sample'} onSelectTab={selectTab} onSelectImage={imageTab === 'cad' ? setCadIndex : imageTab === 'sample' ? setSampleIndex : setImageIndex} />
        : null
  const WorkflowWorkspace = mobileClient && action === 'submit_sample_photos' ? ProductionMobileSampleWorkspace : ProductionWorkflowWorkspace
  const productInfo = detail ? (
    <ProductionDetailProductInfo
      detail={detail}
      imageTab={imageTab}
      imageIndex={Math.min(currentIndex, Math.max(currentImages.length - 1, 0))}
      enableCad={Boolean(detail.cadImages?.length)}
      enableSample={Boolean(detail.sampleImages?.length)}
      sku={sku}
      productionRequirements={productionRequirements}
      followerSku={followerSku}
      followerRequirements={followerRequirements}
      canSalesAct={canEditSalesFields}
      canFollowAct={canEditFollowerFields}
      hideRestricted={hideRestricted}
      busy={busy}
      actions={detailsVisible ? saveAction : null}
      onSelectTab={selectTab}
      onSelectImage={(index) => { if (imageTab === 'cad') setCadIndex(index); else if (imageTab === 'sample') setSampleIndex(index); else setImageIndex(index) }}
      onSkuChange={setSku}
      onProductionRequirementsChange={setProductionRequirements}
      onFollowerSkuChange={setFollowerSku}
      onFollowerRequirementsChange={setFollowerRequirements}
    />
  ) : null

  return (
    <section className="flex h-full min-h-0 flex-1 flex-col items-stretch gap-4 overflow-y-auto xl:flex-row xl:overflow-hidden">
      {loading && <div className="grid min-h-0 min-w-0 flex-1 place-items-center rounded-lg border border-[#dce5e6] bg-white text-sm text-[#607078]"><LoadingStatus>正在加载生产单详情...</LoadingStatus></div>}
      {!loading && error && !detail && <div role="alert" className="min-w-0 flex-1 self-start rounded-lg border border-[#f4c8be] bg-[#fff7f5] px-4 py-3 text-sm text-[#a94a36]">{error}</div>}
      {!loading && detail && <WorkflowWorkspace detail={detail} task={task} content={taskContent} actions={workflowActionsWithVoid} error={error} details={productInfo} detailsVisible={detailsVisible} onToggleDetails={() => setDetailsVisible((visible) => !visible)} />}
      {!loading && detail && (
        <QuoteCommentPanel
          recordId={detail.id}
          canEdit={!detail.voided}
          canMarkQuoterComment={false}
          endpointPrefix="/api/production-workspace"
          refreshKey={commentsRefreshKey}
        />
      )}
      {leaveWarning && <ConfirmDialog title="有未保存的修改" message={leaveWarning.message} confirmLabel="离开页面" variant="danger" onCancel={leaveWarning.reset} onConfirm={leaveWarning.proceed} />}
      {reasonOpen?.action === 'confirm_cad' && (
        <ConfirmDialog
          title={reasonOpen.result}
          message="填写原因"
          confirmLabel="确定"
          reasonRequired
          variant={reasonOpen.result === '作废' ? 'danger' : 'primary'}
          busy={busy}
          onCancel={() => setReasonOpen(null)}
          onConfirm={async (text) => {
            const result = reasonOpen.result
            setReasonOpen(null)
            await runAction({ action: 'confirm_cad', cadResult: result, reason: text })
          }}
        />
      )}
      {voidOpen && (
        <ConfirmDialog title="作废" message="填写原因" confirmLabel="确定" variant="danger" reasonRequired busy={busy} onCancel={() => setVoidOpen(false)} onConfirm={async (text) => { setVoidOpen(false); await runAction({ action: 'void', reason: text }) }} />
      )}
      {remakeOpen && (
        <ProductionChoiceDialog title="重新做样品" options={['可以重新提供样品', '确认退货']} busy={busy} onCancel={() => setRemakeOpen(false)} onConfirm={async (result) => { setRemakeOpen(false); await runAction({ action: 'confirm_remake', remakeResult: result }) }} />
      )}
      {sampleBulkOpen && (
        <ProductionChoiceDialog
          title="确认做大货"
          options={['确认做大货']}
          quantityFor={['确认做大货']}
          busy={busy}
          onCancel={() => setSampleBulkOpen(false)}
          onConfirm={async (_result, _reason, quantity) => {
            setSampleBulkOpen(false)
            await runAction({ action: 'confirm_sample', sampleResult: '确认做大货', orderQuantity: quantity })
          }}
        />
      )}
      {orderOpen && (
        <ProductionConfirmOrderDialog count={1} busy={busy} onCancel={() => setOrderOpen(false)} onConfirm={async (input) => { setOrderOpen(false); await runAction({ action: 'confirm_order', ...input }) }} />
      )}
      {supplierOpen && (
        <ProductionConfirmSupplierDialog count={1} busy={busy} allowQuantity={detail?.sampleResult === '确认做大货'} onCancel={() => setSupplierOpen(false)} onConfirm={async (input) => { setSupplierOpen(false); await runAction({ action: 'confirm_supplier', ...input }) }} />
      )}
    </section>
  )
}

export default ProductionDetailPage
