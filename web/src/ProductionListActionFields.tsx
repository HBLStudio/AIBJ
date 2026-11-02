import { useState } from 'react'
import { isProductionImageAttachment, isProductionVideoAttachment } from '../../shared/production-media'
import { ProductionConfirmOrderDialog } from './ProductionConfirmOrderDialog'
import { ProductionConfirmSupplierDialog } from './ProductionConfirmSupplierDialog'
import { ProductionTaskUpload } from './ProductionCurrentTask'
import { ProductionSampleCapture } from './ProductionSampleCapture'
import { assignmentWorkflowValues } from './productionAssignmentValues'
import { productionDetailWorkflowReturnTargets } from './productionWorkflowPreview'
import { productionPayloadText, type ProductionDetail } from './productionWorkspaceTypes'
import type { ProductionListActionInput } from './productionListAction'
import { UiButton } from './UiButton'
import { ProductionDirectVoidNotice } from './ProductionDirectVoidNotice'
import { bindImageHover, useImagePreview } from './ImagePreview'

export function ProductionListActionFields({ detail, action, busy, files, onFiles, onPrepare, onCancel }: {
  detail: ProductionDetail; action: string; busy: boolean; files: File[]
  onFiles: (files: File[]) => void; onPrepare: (input: ProductionListActionInput) => void
  onCancel: () => void
}) {
  const [result, setResult] = useState('')
  const [reason, setReason] = useState('')
  const [quantity, setQuantity] = useState('')
  const imagePreview = useImagePreview()
  const payload = detail.payload && typeof detail.payload === 'object' && !Array.isArray(detail.payload) ? detail.payload as Record<string, unknown> : {}
  if (action === 'void' && detail.status === '待指派跟单员') return <ProductionDirectVoidNotice requirements={detail.productionRequirements} busy={busy} onCancel={onCancel} onSubmit={() => onPrepare({ action })} />
  if (action === 'confirm_order') return <ProductionConfirmOrderDialog count={1} busy={busy}
    deferredWorkflowChoices={payload.workflowChoicesDeferred === true}
    initialValues={{ orderType: detail.orderType, urgency: detail.urgency, orderQuantity: productionPayloadText(detail.payload, 'orderQuantity') || detail.orderQuantity, handlerId: detail.handler?.unionId, ...assignmentWorkflowValues(detail.payload) }}
    onConfirm={(input) => onPrepare({ action, ...input })} />
  if (action === 'confirm_supplier') return <ProductionConfirmSupplierDialog busy={busy} allowQuantity={detail.sampleResult === '确认做大货'}
    initialValues={{ supplier: detail.supplier || productionPayloadText(detail.payload, 'supplier'), quoterUnionId: detail.quoter?.unionId || productionPayloadText(detail.payload, 'quoterUnionId'), ...(typeof payload.skipLaborConfirmation === 'boolean' ? { needLaborConfirmation: !payload.skipLaborConfirmation } : {}) }}
    onConfirm={(input) => onPrepare({ action, ...input })} />
  if (action === 'return_to_step') {
    const targets = productionDetailWorkflowReturnTargets(detail)
    const target = targets[0]
    return <div className="space-y-5">
      <div role="note" className="rounded-control border border-warning-border bg-warning-surface px-3.5 py-3 text-sm leading-6 text-text">退回给业务重新指派跟单员。原 CAD 文件及本轮 CAD 提交、确认信息将清空，重新指派后须重新上传并提交 CAD。</div>
      <div className="space-y-2 text-sm"><span className="block font-medium text-ink">退回节点</span><span className="block rounded-control border border-border bg-surface-muted px-3 py-2">{target?.label ?? '当前节点不支持退回重新指派'}</span></div>
      <label className="block space-y-2 text-sm"><span className="font-medium text-ink">退回原因 <span className="text-danger">*</span></span><textarea aria-label="退回原因" maxLength={4000} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="请说明退回原因，便于后续跟进。" className="block min-h-32 w-full resize-y rounded-control border border-border bg-surface p-3 leading-6 outline-none transition placeholder:text-muted focus:border-brand focus:ring-2 focus:ring-brand/15" /><span className="block text-xs text-muted">必填，最多 4,000 字。</span></label>
      <div className="sticky bottom-0 z-10 -mx-4 flex justify-end border-t border-border bg-surface px-4 py-4 sm:-mx-5 sm:px-5"><UiButton disabled={busy || !target} variant="warning" onClick={() => onPrepare({ action, returnToStatus: target?.status, reason: reason.trim() })}>校验并继续</UiButton></div>
    </div>
  }
  const options = action === 'confirm_cad' ? ['可生产', '重画']
    : action === 'confirm_sample' ? detail.orderType === '大货' ? ['入库发货'] : ['入库发货', '确认做大货', '重新做']
    : action === 'confirm_remake' ? ['可以重新提供样品', '确认退货'] : []
  const resultKey = action === 'confirm_cad' ? 'cadResult' : action === 'confirm_remake' ? 'remakeResult' : 'sampleResult'
  const attachments = action === 'confirm_cad' || action === 'submit_cad' ? detail.cadImages ?? []
    : action === 'submit_mold_photos' ? detail.moldImages ?? []
    : ['confirm_sample', 'confirm_remake', 'submit_sample_photos'].includes(action) ? detail.sampleImages ?? [] : []
  const media = action === 'submit_sample_photos' || action === 'submit_mold_photos'
  const voidRequest = action === 'void' && detail.status !== '待指派跟单员'
  return <div className="space-y-4">
    {voidRequest && <p className="text-sm text-danger">填写原因后申请作废，等待本单跟单员确认；已产生的工费和合同记录保留。</p>}
    {voidRequest && <label className="block space-y-2 text-sm">作废原因 <span className="text-danger">*</span><textarea aria-label="作废原因" value={reason} onChange={(event) => setReason(event.target.value)} className="block min-h-24 w-full rounded-control border border-border p-3" /></label>}
    {action === 'withdraw_submission' && <p className="text-sm text-warning">跟单员仅在工费仍为「报价处理」时可撤回；报价员提交老板后不能撤回。撤回后回到「跟单确认供应商」，原工费审核记录及数据保留。</p>}
    {action === 'withdraw_submission' && <label className="block space-y-2 text-sm">撤回理由 <span className="text-danger">*</span><textarea aria-label="撤回理由" maxLength={4000} value={reason} onChange={(event) => setReason(event.target.value)} className="block min-h-24 w-full rounded-control border border-border p-3" /></label>}
    {attachments.length > 0 && <section aria-label="已有附件" className="grid grid-cols-2 gap-3 sm:grid-cols-3">{attachments.map((file, index) => <div key={file.fileToken || index} className="min-w-0 rounded-control border border-border p-2">
      {isProductionVideoAttachment(file) ? <video src={file.url} aria-label={file.name} controls preload="metadata" className="aspect-video w-full" /> : isProductionImageAttachment(file) ? <button type="button" aria-label={`放大查看 ${file.name}`} onClick={() => imagePreview.open({ url: file.url, name: file.name })} {...bindImageHover(imagePreview, { url: file.url, name: file.name })} className="block w-full cursor-zoom-in"><img src={file.url} alt={file.name} className="aspect-video w-full object-contain" /></button> : <a href={file.url} target="_blank" rel="noreferrer" className="text-sm text-brand">查看文件</a>}
      <a href={file.url} download={file.name} className="block truncate text-xs text-brand">{file.name || '查看附件'}</a>
    </div>)}</section>}
    {action === 'submit_cad' && <ProductionTaskUpload label="上传 CAD 文件" accept="image/*,video/*,.pdf,application/pdf" files={files} disabled={busy} onAdd={(added) => onFiles([...files, ...added])} onRemove={(index) => onFiles(files.filter((_, i) => i !== index))} />}
    {media && <ProductionSampleCapture productLabel={action === 'submit_mold_photos' ? '模具' : detail.orderType === '大货' ? '大货' : '样品'} attachments={attachments} files={files} disabled={busy} onAdd={(added) => onFiles([...files, ...added])} onRemove={(index) => onFiles(files.filter((_, i) => i !== index))} />}
    {options.length > 0 && <div className="space-y-2 text-sm"><div className="font-medium">处理结果 <span className="text-danger">*</span></div>{options.length === 2 ? <div role="group" aria-label="处理结果" className="grid grid-cols-2 gap-2">{options.map((option) => <button key={option} type="button" aria-pressed={result === option} disabled={busy} onClick={() => setResult(option)} className={`min-h-11 rounded-control border px-3 text-left font-medium transition ${result === option ? 'border-brand bg-brand/10 text-brand ring-1 ring-brand/30' : 'border-border bg-surface text-text hover:border-brand/50'} disabled:cursor-not-allowed disabled:opacity-60`}>{option}</button>)}</div> : <select aria-label="处理结果" value={result} onChange={(event) => setResult(event.target.value)} disabled={busy} className="block h-11 w-full rounded-control border border-border px-3"><option value="">请选择处理结果</option>{options.map((option) => <option key={option}>{option}</option>)}</select>}</div>}
    {(result === '重画' || result === '确认退货') && <label className="block space-y-2 text-sm">原因 <span className="text-danger">*</span><textarea aria-label="原因" maxLength={4000} value={reason} onChange={(event) => setReason(event.target.value)} className="block min-h-24 w-full rounded-control border border-border p-3" /></label>}
    {result === '确认做大货' && <label className="block space-y-2 text-sm">大货数量 <span className="text-danger">*</span><input aria-label="大货数量" type="number" min="1" step="1" value={quantity} onChange={(event) => setQuantity(event.target.value)} className="block h-11 w-full rounded-control border border-border px-3" /></label>}
    {action === 'confirm_void' && <p className="text-sm text-danger">同意后该生产单将作废并结束流程，已产生的工费和合同记录保留。</p>}
    <div className="flex justify-end border-t border-border pt-4"><UiButton disabled={busy || (action === 'withdraw_submission' && !reason.trim())} variant={action === 'void' || action === 'confirm_void' ? 'danger' : action === 'withdraw_submission' ? 'warning' : 'primary'} onClick={() => onPrepare({ action, ...(voidRequest ? { reason: reason.trim() } : {}), ...(action === 'withdraw_submission' ? { reason: reason.trim() } : {}), ...(options.length ? { [resultKey]: result, reason: reason.trim(), ...(result === '确认做大货' ? { orderQuantity: Number(quantity) } : {}) } : {}) })}>校验并继续</UiButton></div>
  </div>
}
