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

export function ProductionListActionFields({ detail, action, busy, files, onFiles, onPrepare }: {
  detail: ProductionDetail; action: string; busy: boolean; files: File[]
  onFiles: (files: File[]) => void; onPrepare: (input: ProductionListActionInput) => void
}) {
  const [result, setResult] = useState('')
  const [reason, setReason] = useState('')
  const [quantity, setQuantity] = useState('')
  const [returnToStatus, setReturnToStatus] = useState('')
  const payload = detail.payload && typeof detail.payload === 'object' && !Array.isArray(detail.payload) ? detail.payload as Record<string, unknown> : {}
  if (action === 'confirm_order') return <ProductionConfirmOrderDialog count={1} busy={busy}
    deferredWorkflowChoices={payload.workflowChoicesDeferred === true}
    initialValues={{ orderType: detail.orderType, urgency: detail.urgency, orderQuantity: productionPayloadText(detail.payload, 'orderQuantity') || detail.orderQuantity, handlerId: detail.handler?.unionId, ...assignmentWorkflowValues(detail.payload) }}
    onConfirm={(input) => onPrepare({ action, ...input })} />
  if (action === 'confirm_supplier') return <ProductionConfirmSupplierDialog busy={busy} allowQuantity={detail.sampleResult === '确认做大货'}
    initialValues={{ supplier: detail.supplier || productionPayloadText(detail.payload, 'supplier'), quoterUnionId: detail.quoter?.unionId || productionPayloadText(detail.payload, 'quoterUnionId'), ...(typeof payload.skipLaborConfirmation === 'boolean' ? { needLaborConfirmation: !payload.skipLaborConfirmation } : {}) }}
    onConfirm={(input) => onPrepare({ action, ...input })} />
  if (action === 'return_to_step') {
    const targets = productionDetailWorkflowReturnTargets(detail)
    return <div className="space-y-4">
      <p className="text-sm text-warning">退回后仅调整生产当前节点；已保存的工费审批和合同记录均保留。</p>
      <label className="block space-y-2 text-sm">退回节点 <span className="text-danger">*</span><select aria-label="退回节点" value={returnToStatus} onChange={(event) => setReturnToStatus(event.target.value)} disabled={!targets.length} className="block h-11 w-full rounded-control border border-border px-3"><option value="">请选择已完成的前置节点</option>{targets.map((target) => <option key={target.key} value={target.status}>{target.label}</option>)}</select></label>
      {!targets.length && <p role="status" className="text-sm text-muted">当前流程没有可退回的已完成前置节点。</p>}
      <label className="block space-y-2 text-sm">退回原因 <span className="text-danger">*</span><textarea aria-label="退回原因" maxLength={4000} value={reason} onChange={(event) => setReason(event.target.value)} className="block min-h-24 w-full rounded-control border border-border p-3" /></label>
      <div className="flex justify-end border-t border-border pt-4"><UiButton disabled={busy || !targets.length} variant="warning" onClick={() => onPrepare({ action, returnToStatus, reason: reason.trim() })}>校验并继续</UiButton></div>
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
    {action === 'void' && <p className="text-sm text-danger">{voidRequest ? '填写原因后申请作废，等待本单跟单员确认；已产生的工费和合同记录保留。' : '确认后将直接作废并删除此生产单，无需填写原因，无需跟单员同意。'}</p>}
    {voidRequest && <label className="block space-y-2 text-sm">作废原因 <span className="text-danger">*</span><textarea aria-label="作废原因" value={reason} onChange={(event) => setReason(event.target.value)} className="block min-h-24 w-full rounded-control border border-border p-3" /></label>}
    {action === 'withdraw_submission' && <p className="text-sm text-warning">仅工费提交老板审核前可撤回。撤回后回到「待确认供应商」，原工费审核记录及数据保留。</p>}
    {action === 'withdraw_submission' && <label className="block space-y-2 text-sm">撤回理由 <span className="text-danger">*</span><textarea aria-label="撤回理由" maxLength={4000} value={reason} onChange={(event) => setReason(event.target.value)} className="block min-h-24 w-full rounded-control border border-border p-3" /></label>}
    {attachments.length > 0 && <section aria-label="已有附件" className="grid grid-cols-2 gap-3 sm:grid-cols-3">{attachments.map((file, index) => <div key={file.fileToken || index} className="min-w-0 rounded-control border border-border p-2">
      {isProductionVideoAttachment(file) ? <video src={file.url} aria-label={file.name} controls preload="metadata" className="aspect-video w-full" /> : isProductionImageAttachment(file) ? <a href={file.url} target="_blank" rel="noreferrer"><img src={file.url} alt={file.name} className="aspect-video w-full object-contain" /></a> : <a href={file.url} target="_blank" rel="noreferrer" className="text-sm text-brand">查看文件</a>}
      <a href={file.url} download={file.name} className="block truncate text-xs text-brand">{file.name || '查看附件'}</a>
    </div>)}</section>}
    {action === 'submit_cad' && <ProductionTaskUpload label="上传 CAD 文件" accept="image/*,video/*,.pdf,application/pdf" files={files} disabled={busy} onAdd={(added) => onFiles([...files, ...added])} onRemove={(index) => onFiles(files.filter((_, i) => i !== index))} />}
    {media && <ProductionSampleCapture productLabel={action === 'submit_mold_photos' ? '模具' : detail.orderType === '大货' ? '大货' : '样品'} attachments={attachments} files={files} disabled={busy} onAdd={(added) => onFiles([...files, ...added])} onRemove={(index) => onFiles(files.filter((_, i) => i !== index))} />}
    {options.length > 0 && <label className="block space-y-2 text-sm">处理结果 <span className="text-danger">*</span><select aria-label="处理结果" value={result} onChange={(event) => setResult(event.target.value)} className="block h-11 w-full rounded-control border border-border px-3"><option value="">请选择处理结果</option>{options.map((option) => <option key={option}>{option}</option>)}</select></label>}
    {(result === '重画' || result === '确认退货') && <label className="block space-y-2 text-sm">原因 <span className="text-danger">*</span><textarea aria-label="原因" maxLength={4000} value={reason} onChange={(event) => setReason(event.target.value)} className="block min-h-24 w-full rounded-control border border-border p-3" /></label>}
    {result === '确认做大货' && <label className="block space-y-2 text-sm">大货数量 <span className="text-danger">*</span><input aria-label="大货数量" type="number" min="1" step="1" value={quantity} onChange={(event) => setQuantity(event.target.value)} className="block h-11 w-full rounded-control border border-border px-3" /></label>}
    {action === 'confirm_void' && <p className="text-sm text-danger">同意后该生产单将作废并结束流程，已产生的工费和合同记录保留。</p>}
    <div className="flex justify-end border-t border-border pt-4"><UiButton disabled={busy || (action === 'withdraw_submission' && !reason.trim())} variant={action === 'void' || action === 'confirm_void' ? 'danger' : action === 'withdraw_submission' ? 'warning' : 'primary'} onClick={() => onPrepare({ action, ...(voidRequest ? { reason: reason.trim() } : {}), ...(action === 'withdraw_submission' ? { reason: reason.trim() } : {}), ...(options.length ? { [resultKey]: result, reason: reason.trim(), ...(result === '确认做大货' ? { orderQuantity: Number(quantity) } : {}) } : {}) })}>校验并继续</UiButton></div>
  </div>
}
