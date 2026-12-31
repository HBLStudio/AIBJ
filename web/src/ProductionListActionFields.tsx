import { useState } from 'react'
import { ProductionMoldConfirmation } from './ProductionMoldConfirmation'
import { ProductionConfirmOrderDialog } from './ProductionConfirmOrderDialog'
import { ProductionTaskUpload } from './ProductionCurrentTask'
import { ProductionSampleCapture } from './ProductionSampleCapture'
import { assignmentWorkflowValues } from './productionAssignmentValues'
import { productionDetailWorkflowReturnTargets } from './productionWorkflowPreview'
import { productionPayloadText, type ProductionDetail } from './productionWorkspaceTypes'
import { productionRemakeResultLabel, type ProductionListActionInput } from './productionListAction'
import { UiButton } from './UiButton'
import { ProductionDirectVoidNotice } from './ProductionDirectVoidNotice'
import { ProductionListAttachments } from './ProductionListAttachments'
import { ProductionBulkMoldChoice } from './ProductionBulkMoldChoice'
import { ProductionProductImagesChoice } from './ProductionProductImagesChoice'
import { ProductionSupplierStep } from './ProductionSupplierStep'
import { ProductionSupplierConfirmUpload } from './ProductionSupplierConfirmUpload'
import { isProductionPreSupplierDirectVoid, productionWithdrawSupplierMessage } from './productionRowAction'
import { productionNeedsLaborConfirmation } from '../../shared/production-labor-choice'
import { productionPayloadBoolean } from '../../shared/production-payload-values'

const optionDisplayLabels: Record<string, string> = {
  入库发货: '确认入库发货',
  确认做大货: '转做大货',
  重新做: '退回重做',
  退回重交影像: '退回重交影像',
}
const optionLabel = (option: string) => optionDisplayLabels[option] ?? productionRemakeResultLabel(option)

const resultTone = (result: string) => result === '确认退货' ? 'danger' : result === '重画' || result === '重新做' || result === '退回重交影像' ? 'warning' : 'primary'
const selectedResultClass = {
  primary: 'border-brand bg-brand/10 text-brand ring-1 ring-brand/30',
  warning: 'border-warning-border bg-warning-surface text-warning ring-1 ring-warning/30',
  danger: 'border-danger-border bg-danger-surface text-danger ring-1 ring-danger/30',
}

export function ProductionListActionFields({ detail, action, busy, files, onFiles, onPrepare, onCancel, onRefresh = async () => undefined }: {
  detail: ProductionDetail; action: string; busy: boolean; files: File[]
  onFiles: (files: File[]) => void; onPrepare: (input: ProductionListActionInput) => void
  onCancel: () => void; onRefresh?: () => Promise<unknown>
}) {
  const [result, setResult] = useState('')
  const [reason, setReason] = useState('')
  const [quantity, setQuantity] = useState('')
  const [needsMold, setNeedsMold] = useState<boolean | null>(null)
  const [needsProductImages, setNeedsProductImages] = useState<boolean | null>(null)
  const [closeNote, setCloseNote] = useState('')
  const payload = detail.payload && typeof detail.payload === 'object' && !Array.isArray(detail.payload) ? detail.payload as Record<string, unknown> : {}
  if (action === 'resubmit') return <div className="space-y-4 text-sm leading-6">
    <p>将保留原单的全部业务资料和附件，创建一条新生产单。原作废单及历史记录保留。</p>
    <p>{detail.designSalesperson ? '新单由设计开发本人跟单，从「跟单确认供应商」重新办理。' : '新单从「业务指派跟单」重新办理。'}工费审核、合同下单及后续流程均须重新办理。</p>
    <div className="flex justify-end gap-2"><UiButton disabled={busy} onClick={onCancel}>取消</UiButton><UiButton variant="primary" disabled={busy} onClick={() => onPrepare({ action })}>{busy ? '正在重新提交已作废生产单…' : '重新提交已作废生产单（生成新单）'}</UiButton></div>
  </div>
  if (action === 'request_close') return <div className="space-y-4 text-sm leading-6">
    <p>提交后将通知生产结单审核人。审核通过前，生产流程保持当前环节不变；关联工费和合同资料不受影响。</p>
    {detail.closeStatus === '已拒绝' && <p className="rounded-control bg-warning-surface p-3 text-warning">上次结单申请已被拒绝{detail.closeReviewNote ? `：${detail.closeReviewNote}` : '。'}本次可重新提交。</p>}
    <label className="block space-y-2 text-sm"><span className="font-medium text-ink">申请说明（选填）</span><textarea aria-label="结单申请说明" maxLength={4000} value={closeNote} onChange={(event) => setCloseNote(event.target.value)} placeholder="可说明结单原因或需核对的资料。" className="block min-h-28 w-full resize-y rounded-control border border-border bg-surface p-3 leading-6 outline-none transition placeholder:text-muted focus:border-brand focus:ring-2 focus:ring-brand/15" /><span className="block text-xs text-muted">最多 4,000 字。</span></label>
    <div className="sticky bottom-0 -mx-4 flex justify-end border-t border-border bg-surface px-4 py-4 sm:-mx-5 sm:px-5"><UiButton disabled={busy} variant="primary" onClick={() => onPrepare({ action, ...(closeNote.trim() ? { reason: closeNote.trim() } : {}) })}>提交生产单结单申请</UiButton></div>
  </div>
  if (action === 'request_pause') return <div className="space-y-4 text-sm leading-6">
    <p className="rounded-control border border-warning-border bg-warning-surface p-3 text-warning">提交后系统将自动通知跟单、报价、采购及老板，并立即锁定原生产流程推进。跟单人员线下联系供应商确认收到暂停通知、上传供应商确认截图并提交后，生产单正式进入「已暂停生产」状态。</p>
    <label className="block space-y-2 text-sm"><span className="font-medium text-ink">暂停原因 <span className="text-danger">*</span></span><textarea aria-label="暂停原因" maxLength={4000} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="请填写需要暂停生产的原因，便于跟单同步供应商。" className="block min-h-28 w-full resize-y rounded-control border border-border bg-surface p-3 leading-6 outline-none transition placeholder:text-muted focus:border-brand focus:ring-2 focus:ring-brand/15" /><span className="block text-xs text-muted">必填，最多 4,000 字。</span></label>
    <div className="sticky bottom-0 -mx-4 flex justify-end gap-2 border-t border-border bg-surface px-4 py-4 sm:-mx-5 sm:px-5"><UiButton disabled={busy} onClick={onCancel}>取消</UiButton><UiButton disabled={busy || !reason.trim()} variant="warning" onClick={() => onPrepare({ action, reason: reason.trim() })}>申请暂停生产</UiButton></div>
  </div>
  if (action === 'request_resume') return <div className="space-y-4 text-sm leading-6">
    <p className="rounded-control border border-border bg-brand-surface p-3 text-text">提交后系统将自动通知跟单、报价、采购及老板。跟单人员线下联系供应商确认收到启用通知、上传供应商确认截图并提交后，生产单将恢复至暂停前的原生产环节。</p>
    <label className="block space-y-2 text-sm"><span className="font-medium text-ink">启用说明（选填）</span><textarea aria-label="启用说明" maxLength={4000} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="可填写恢复生产的说明或交期提示。" className="block min-h-24 w-full resize-y rounded-control border border-border bg-surface p-3 leading-6 outline-none transition placeholder:text-muted focus:border-brand focus:ring-2 focus:ring-brand/15" /></label>
    <div className="sticky bottom-0 -mx-4 flex justify-end gap-2 border-t border-border bg-surface px-4 py-4 sm:-mx-5 sm:px-5"><UiButton disabled={busy} onClick={onCancel}>取消</UiButton><UiButton disabled={busy} variant="primary" onClick={() => onPrepare({ action, ...(reason.trim() ? { reason: reason.trim() } : {}) })}>申请启用生产</UiButton></div>
  </div>
  if (action === 'confirm_pause' || action === 'confirm_resume' || action === 'confirm_void') {
    const confirmMeta = action === 'confirm_pause'
      ? { title: '请先线下联系供应商确认已收到「暂停生产」通知，上传供应商确认聊天截图后提交。提交后系统自动通知业务、报价、采购及老板，生产单进入「已暂停生产」。', button: '确认暂停生产', variant: 'warning' as const }
      : action === 'confirm_resume'
        ? { title: '请先线下联系供应商确认已收到「启用生产」通知，上传供应商确认聊天截图后提交。提交后系统自动通知业务、报价、采购及老板，生产单恢复原流程环节。', button: '确认启用生产', variant: 'primary' as const }
        : { title: '请先线下联系供应商确认已收到「作废生产单」通知，上传供应商确认聊天截图后提交。提交后系统自动通知业务、报价、采购及老板，生产单转入「已作废」。', button: '确认作废生产单', variant: 'danger' as const }
    return <div className="space-y-4 text-sm leading-6">
      <p className="rounded-control border border-border bg-surface-muted/50 p-3 text-text">{confirmMeta.title}</p>
      <ProductionSupplierConfirmUpload files={files} disabled={busy} onChange={onFiles} />
      <label className="block space-y-2 text-sm"><span className="font-medium text-ink">跟单备注（选填）</span><textarea aria-label="跟单确认备注" maxLength={4000} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="可补充与供应商沟通的说明。" className="block min-h-24 w-full resize-y rounded-control border border-border bg-surface p-3 leading-6 outline-none transition placeholder:text-muted focus:border-brand focus:ring-2 focus:ring-brand/15" /></label>
      <div className="sticky bottom-0 -mx-4 flex justify-end gap-2 border-t border-border bg-surface px-4 py-4 sm:-mx-5 sm:px-5"><UiButton disabled={busy} onClick={onCancel}>取消</UiButton><UiButton disabled={busy || !files.length} variant={confirmMeta.variant} onClick={() => onPrepare({ action, ...(reason.trim() ? { reason: reason.trim() } : {}) })}>{confirmMeta.button}</UiButton></div>
    </div>
  }
  if (action === 'void' && (detail.underlyingWorkflowStatus || detail.status) === '待指派跟单员' && !detail.contractPreviouslyIssued) return <ProductionDirectVoidNotice busy={busy} onCancel={onCancel} onSubmit={() => onPrepare({ action })} />
  if (action === 'confirm_order') return <ProductionConfirmOrderDialog count={1} busy={busy}
    deferredWorkflowChoices={productionPayloadBoolean(payload, 'workflowChoicesDeferred') === true}
    initialValues={{ orderType: detail.orderType, urgency: detail.urgency, orderQuantity: productionPayloadText(detail.payload, 'orderQuantity') || detail.orderQuantity, handlerId: detail.handler?.unionId, ...assignmentWorkflowValues(detail.payload) }}
    onConfirm={(input) => onPrepare({ action, ...input })} />
  if (action === 'confirm_supplier') return <ProductionSupplierStep detail={detail} canEditSalesFields={detail.canEditSalesFields === true} busy={busy} allowQuantity={detail.sampleResult === '确认做大货'}
    beforeSave={async () => true} onRefresh={onRefresh} onDirtyChange={() => undefined}
    finalImages={{ images: detail.finalConfirmationImages ?? [], files, onFiles, sourceSynced: detail.finalConfirmationFromCad || detail.designSourceSync }}
    initialValues={{ supplier: detail.supplier || productionPayloadText(detail.payload, 'supplier'), quoterUnionId: detail.quoter?.unionId || productionPayloadText(detail.payload, 'quoterUnionId'), needLaborConfirmation: productionNeedsLaborConfirmation(payload) }}
    onConfirm={(input) => onPrepare({ action, ...input })} />
  if (action === 'return_to_step') {
    const targets = productionDetailWorkflowReturnTargets(detail)
    const target = targets[0]
    return <div className="space-y-5">
      <div className="space-y-2 text-sm"><span className="block font-medium text-ink">退回后环节</span><span className="block rounded-control border border-border bg-surface-muted px-3 py-2">{target?.label ?? '当前环节无法退回重新指派'}</span></div>
      <label className="block space-y-2 text-sm"><span className="font-medium text-ink">退回原因 <span className="text-danger">*</span></span><textarea aria-label="退回原因" maxLength={4000} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="请说明退回原因，便于后续跟进。" className="block min-h-32 w-full resize-y rounded-control border border-border bg-surface p-3 leading-6 outline-none transition placeholder:text-muted focus:border-brand focus:ring-2 focus:ring-brand/15" /><span className="block text-xs text-muted">必填，最多 4,000 字。</span></label>
      <div className="sticky bottom-0 z-10 -mx-4 flex justify-end border-t border-border bg-surface px-4 py-4 sm:-mx-5 sm:px-5"><UiButton disabled={busy || !target} variant="warning" onClick={() => onPrepare({ action, returnToStatus: target?.status, reason: reason.trim() })}>确认退回</UiButton></div>
    </div>
  }
  const requiresProductImages = detail.needsProductImages !== false && productionPayloadBoolean(payload, 'needsProductImages') !== false
  const skipProductImages = action === 'submit_sample_photos' && !requiresProductImages
  const options = action === 'confirm_cad' ? ['可生产', '重画']
    : action === 'confirm_sample' ? detail.orderType === '大货' ? requiresProductImages ? ['入库发货', '退回重交影像'] : ['入库发货'] : ['入库发货', '确认做大货', '重新做']
    : action === 'confirm_remake' ? ['可以重新提供样品', '确认退货'] : []
  const resultKey = action === 'confirm_cad' ? 'cadResult' : action === 'confirm_remake' ? 'remakeResult' : 'sampleResult'
  const attachments = action === 'confirm_cad' || action === 'submit_cad' ? detail.cadImages ?? []
    : action === 'submit_mold_photos' ? detail.moldImages ?? []
    : ['confirm_sample', 'confirm_remake'].includes(action) ? [...(detail.sampleImages ?? []), ...(detail.moldImages ?? [])] : action === 'submit_sample_photos' && requiresProductImages ? detail.sampleImages ?? [] : []
  const media = (action === 'submit_sample_photos' && requiresProductImages) || action === 'submit_mold_photos'
  const preSupplierDirectVoid = action === 'void' && isProductionPreSupplierDirectVoid(detail)
  const voidRequest = action === 'void' && (detail.underlyingWorkflowStatus || detail.status) !== '待指派跟单员'
  const submitLabel = action === 'confirm_mold' ? '确认版种影像'
    : action === 'submit_cad' ? '提交CAD图'
      : skipProductImages ? '直接入库发货（免产品影像）'
        : media ? action === 'submit_mold_photos' ? '提交版种影像' : '提交产品影像'
          : action === 'withdraw_submission' ? '确认退回'
            : action === 'void' ? (preSupplierDirectVoid ? '直接作废生产单' : '发起作废生产单')
              : options.length > 0 ? result ? optionLabel(result) : action === 'confirm_cad' ? '选择CAD图处理结果' : action === 'confirm_remake' ? '选择返工或退货结果' : '选择样品确认结果'
                : '提交当前办理'
  return <div className="space-y-4">
    {action === 'void' && preSupplierDirectVoid && <p className="rounded-control bg-danger-surface p-3 text-sm text-danger">当前尚未确认供应商，确认后将直接作废生产单并转入「已作废」视图，无需跟单上传供应商确认截图。</p>}
    {action === 'void' && !preSupplierDirectVoid && <p className="rounded-control border border-warning-border bg-warning-surface p-3 text-sm text-warning">发起作废后系统将自动通知跟单、报价、采购及老板。跟单人员线下联系供应商确认并上传供应商确认截图提交后，生产单正式转入「已作废」。</p>}
    {skipProductImages && <p className="rounded-control bg-brand-surface p-3 text-sm leading-6 text-text">无需提交产品影像，将直接入库。确认提交后将直接入库发货并完成当前生产单，无需再经业务确认。</p>}
    {action === 'confirm_mold' && <ProductionMoldConfirmation detail={detail} />}
    {voidRequest && <label className="block space-y-2 text-sm">作废原因 <span className="text-danger">*</span><textarea aria-label="作废原因" value={reason} onChange={(event) => setReason(event.target.value)} className="block min-h-24 w-full rounded-control border border-border p-3" /></label>}
    {action === 'withdraw_submission' && <>
      <p className="rounded-control bg-warning-surface p-3 text-sm leading-6 text-warning">{productionWithdrawSupplierMessage}</p>
      <label className="block space-y-2 text-sm">
        退回原因 <span className="text-danger">*</span>
        <textarea aria-label="退回原因" maxLength={4000} value={reason} onChange={(event) => setReason(event.target.value)} className="block min-h-24 w-full rounded-control border border-border p-3" />
      </label>
    </>}
    {action === 'submit_cad' && <>
      {attachments.length > 0 && <section aria-label="当前CAD图" className="space-y-2">
        <h3 className="text-sm font-medium text-ink">当前CAD图</h3>
        <ProductionListAttachments files={attachments} download={false} />
        <p className="text-xs text-muted">可直接提交当前CAD图；上传新文件后会替换当前版本。</p>
      </section>}
      <ProductionTaskUpload label={attachments.length ? '上传新CAD图' : '上传CAD图'} accept="image/*,video/*,.pdf,application/pdf" files={files} disabled={busy} onAdd={(added) => onFiles([...files, ...added])} onRemove={(index) => onFiles(files.filter((_, i) => i !== index))} />
    </>}
    {media && <ProductionSampleCapture productLabel={action === 'submit_mold_photos' ? '版种' : detail.orderType === '大货' ? '大货' : '样品'} attachments={attachments} files={files} disabled={busy} onAdd={(added) => onFiles([...files, ...added])} onRemove={(index) => onFiles(files.filter((_, i) => i !== index))} />}
    {options.length > 0 && <div className="space-y-2 text-sm"><div className="font-medium">处理结果 <span className="text-danger">*</span></div>{options.length === 2 ? <div role="group" aria-label="处理结果" className="grid grid-cols-2 gap-2">{options.map((option) => <button key={option} type="button" aria-pressed={result === option} disabled={busy} onClick={() => setResult(option)} className={`min-h-11 rounded-control border px-3 text-left font-medium transition ${result === option ? selectedResultClass[resultTone(option)] : 'border-border bg-surface text-text hover:border-border-strong'} disabled:cursor-not-allowed disabled:opacity-60`}>{optionLabel(option)}</button>)}</div> : <select aria-label="处理结果" value={result} onChange={(event) => { setResult(event.target.value); setNeedsMold(null); setNeedsProductImages(null) }} disabled={busy} className={`block h-11 w-full rounded-control border px-3 ${result ? selectedResultClass[resultTone(result)] : 'border-border'}`}><option value="">请选择处理结果</option>{options.map((option) => <option key={option} value={option}>{optionLabel(option)}</option>)}</select>}</div>}
    {action === 'confirm_remake' && (
      result === '确认退货'
        ? <p className="rounded-control border border-danger-border bg-danger-surface p-3 text-sm leading-6 text-danger">本单转入「已退货」并结束流程。供应商还可以返工时，请选择「退回返工」。</p>
        : result === '可以重新提供样品'
          ? <p className="rounded-control border border-warning-border bg-warning-surface p-3 text-sm leading-6 text-warning">原单进入「{requiresProductImages ? '跟单提交产品影像' : '跟单直接入库'}」，返工完成后可继续办理。</p>
          : null
    )}
    {(result === '重画' || result === '确认退货' || result === '退回重交影像') && <label className="block space-y-2 text-sm">{result === '退回重交影像' ? '退回原因' : '原因'} <span className="text-danger">*</span><textarea aria-label={result === '退回重交影像' ? '退回原因' : '原因'} maxLength={4000} value={reason} onChange={(event) => setReason(event.target.value)} className="block min-h-24 w-full rounded-control border border-border p-3" /></label>}
    {result === '确认做大货' && <label className="block space-y-2 text-sm">大货数量 <span className="text-danger">*</span><input aria-label="大货数量" type="number" min="1" step="1" value={quantity} onChange={(event) => setQuantity(event.target.value)} className="block h-11 w-full rounded-control border border-border px-3" /></label>}
    {result === '确认做大货' && <><ProductionBulkMoldChoice value={needsMold} busy={busy} onChange={setNeedsMold} /><ProductionProductImagesChoice value={needsProductImages} busy={busy} onChange={setNeedsProductImages} /></>}
    <div className="sticky bottom-0 flex justify-end border-t border-border bg-surface py-3"><UiButton disabled={busy || (action === 'withdraw_submission' && !reason.trim())} variant={action === 'void' || action === 'confirm_void' ? 'danger' : action === 'withdraw_submission' ? 'warning' : resultTone(result)} onClick={() => onPrepare({ action, ...(voidRequest ? { reason: reason.trim() } : {}), ...(action === 'withdraw_submission' ? { reason: reason.trim() } : {}), ...(options.length ? { [resultKey]: result, reason: reason.trim(), ...(result === '确认做大货' ? { orderQuantity: Number(quantity), needsMold, needsProductImages } : {}) } : {}) })}>{submitLabel}</UiButton></div>
  </div>
}
