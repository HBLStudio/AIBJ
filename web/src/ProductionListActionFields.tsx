import { useState } from 'react'
import { ProductionMoldConfirmation } from './ProductionMoldConfirmation'
import { ProductionConfirmOrderDialog } from './ProductionConfirmOrderDialog'
import { ProductionTaskUpload } from './ProductionCurrentTask'
import { ProductionSampleCapture } from './ProductionSampleCapture'
import { assignmentWorkflowValues } from './productionAssignmentValues'
import { productionDetailWorkflowReturnTargets } from './productionWorkflowPreview'
import { productionPayloadText, type ProductionDetail } from './productionWorkspaceTypes'
import type { ProductionListActionInput } from './productionListAction'
import { UiButton } from './UiButton'
import { ProductionDirectVoidNotice } from './ProductionDirectVoidNotice'
import { ProductionListAttachments } from './ProductionListAttachments'
import { ProductionBulkMoldChoice } from './ProductionBulkMoldChoice'
import { ProductionProductImagesChoice } from './ProductionProductImagesChoice'
import { ProductionSupplierStep } from './ProductionSupplierStep'

const optionDisplayLabels: Record<string, string> = {
  入库发货: '确认入库发货',
  确认做大货: '转做大货',
  重新做: '退回重做',
  可以重新提供样品: '同意重做',
}
const optionLabel = (option: string) => optionDisplayLabels[option] ?? option

const resultTone = (result: string) => result === '确认退货' ? 'danger' : result === '重画' || result === '重新做' ? 'warning' : 'primary'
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
    <div className="flex justify-end gap-2"><UiButton disabled={busy} onClick={onCancel}>取消</UiButton><UiButton variant="primary" disabled={busy} onClick={() => onPrepare({ action })}>{busy ? '正在再次提交…' : '再次提交'}</UiButton></div>
  </div>
  if (action === 'request_close') return <div className="space-y-4 text-sm leading-6">
    <p>提交后将通知生产结单审核人。审核通过前，生产流程保持当前环节不变；关联工费和合同资料不受影响。</p>
    {detail.closeStatus === '已拒绝' && <p className="rounded-control bg-warning-surface p-3 text-warning">上次结单申请已被拒绝{detail.closeReviewNote ? `：${detail.closeReviewNote}` : '。'}本次可重新提交。</p>}
    <label className="block space-y-2 text-sm"><span className="font-medium text-ink">申请说明（选填）</span><textarea aria-label="结单申请说明" maxLength={4000} value={closeNote} onChange={(event) => setCloseNote(event.target.value)} placeholder="可说明结单原因或需核对的资料。" className="block min-h-28 w-full resize-y rounded-control border border-border bg-surface p-3 leading-6 outline-none transition placeholder:text-muted focus:border-brand focus:ring-2 focus:ring-brand/15" /><span className="block text-xs text-muted">最多 4,000 字。</span></label>
    <div className="sticky bottom-0 -mx-4 flex justify-end border-t border-border bg-surface px-4 py-4 sm:-mx-5 sm:px-5"><UiButton disabled={busy} variant="primary" onClick={() => onPrepare({ action, ...(closeNote.trim() ? { reason: closeNote.trim() } : {}) })}>提交结单申请</UiButton></div>
  </div>
  if (action === 'approve_close' || action === 'reject_close') {
    const canApproveClose = Boolean(detail.actions?.includes('approve_close'))
    const canRejectClose = Boolean(detail.actions?.includes('reject_close'))
    return <div className="space-y-4 text-sm leading-6">
    <section aria-label="结单申请信息" className="space-y-1 rounded-control border border-border bg-surface-muted p-3">
      <p><span className="text-muted">申请人：</span>{detail.closeRequestedBy?.name || detail.closeRequestedBy?.unionId || '未记录'}</p>
      <p><span className="text-muted">当前流程：</span>{detail.closeStatus === '待审核' ? '结单待审核' : detail.status}{detail.orderType ? ` · ${detail.orderType}` : ''}</p>
      {detail.closeRequestNote && <p className="whitespace-pre-wrap"><span className="text-muted">申请说明：</span>{detail.closeRequestNote}</p>}
    </section>
    <p className="rounded-control bg-warning-surface p-3 text-warning">通过后，不论当前单据处于何种状态，生产流程都会立即结束并归入结单视图；已产生的工费和合同也会归入各自工作台的结单视图。拒绝后保留原流程，可重新申请。</p>
    <label className="block space-y-2 text-sm"><span className="font-medium text-ink">{canRejectClose ? '审核意见（拒绝时必填）' : '审核意见（选填）'}</span><textarea aria-label="结单审核意见" maxLength={4000} value={closeNote} onChange={(event) => setCloseNote(event.target.value)} placeholder={canRejectClose ? '通过时可填写审核说明；拒绝时请说明原因。' : '可填写审核说明。'} className="block min-h-28 w-full resize-y rounded-control border border-border bg-surface p-3 leading-6 outline-none transition placeholder:text-muted focus:border-brand focus:ring-2 focus:ring-brand/15" /></label>
    <div className="sticky bottom-0 -mx-4 flex flex-wrap justify-end gap-2 border-t border-border bg-surface px-4 py-4 sm:-mx-5 sm:px-5">
      {canRejectClose && <UiButton disabled={busy || !closeNote.trim()} variant="danger" onClick={() => onPrepare({ action: 'reject_close', reason: closeNote.trim() })}>拒绝申请</UiButton>}
      {canApproveClose && <UiButton disabled={busy} variant="primary" onClick={() => onPrepare({ action: 'approve_close', ...(closeNote.trim() ? { reason: closeNote.trim() } : {}) })}>通过结单</UiButton>}
    </div>
  </div>
  }
  if (action === 'void' && detail.status === '待指派跟单员' && !detail.designSalesperson) return <ProductionDirectVoidNotice busy={busy} onCancel={onCancel} onSubmit={() => onPrepare({ action })} />
  if (action === 'confirm_order') return <ProductionConfirmOrderDialog count={1} busy={busy}
    deferredWorkflowChoices={payload.workflowChoicesDeferred === true}
    initialValues={{ orderType: detail.orderType, urgency: detail.urgency, orderQuantity: productionPayloadText(detail.payload, 'orderQuantity') || detail.orderQuantity, handlerId: detail.handler?.unionId, ...assignmentWorkflowValues(detail.payload) }}
    onConfirm={(input) => onPrepare({ action, ...input })} />
  if (action === 'confirm_supplier') return <ProductionSupplierStep detail={detail} canEditSalesFields={detail.canEditSalesFields === true} busy={busy} allowQuantity={detail.sampleResult === '确认做大货'}
    beforeSave={async () => true} onRefresh={onRefresh} onDirtyChange={() => undefined}
    finalImages={{ images: detail.finalConfirmationImages ?? [], files, onFiles, sourceSynced: detail.finalConfirmationFromCad || detail.designSourceSync }}
    initialValues={{ supplier: detail.supplier || productionPayloadText(detail.payload, 'supplier'), quoterUnionId: detail.quoter?.unionId || productionPayloadText(detail.payload, 'quoterUnionId'), ...(typeof payload.skipLaborConfirmation === 'boolean' ? { needLaborConfirmation: !payload.skipLaborConfirmation } : {}) }}
    onConfirm={(input) => onPrepare({ action, ...input })} />
  if (action === 'return_to_step') {
    const targets = productionDetailWorkflowReturnTargets(detail)
    const target = targets[0]
    return <div className="space-y-5">
      <div className="space-y-2 text-sm"><span className="block font-medium text-ink">退回节点</span><span className="block rounded-control border border-border bg-surface-muted px-3 py-2">{target?.label ?? '当前节点不支持退回重新指派'}</span></div>
      <label className="block space-y-2 text-sm"><span className="font-medium text-ink">退回原因 <span className="text-danger">*</span></span><textarea aria-label="退回原因" maxLength={4000} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="请说明退回原因，便于后续跟进。" className="block min-h-32 w-full resize-y rounded-control border border-border bg-surface p-3 leading-6 outline-none transition placeholder:text-muted focus:border-brand focus:ring-2 focus:ring-brand/15" /><span className="block text-xs text-muted">必填，最多 4,000 字。</span></label>
      <div className="sticky bottom-0 z-10 -mx-4 flex justify-end border-t border-border bg-surface px-4 py-4 sm:-mx-5 sm:px-5"><UiButton disabled={busy || !target} variant="warning" onClick={() => onPrepare({ action, returnToStatus: target?.status, reason: reason.trim() })}>提交退回</UiButton></div>
    </div>
  }
  const options = action === 'confirm_cad' ? ['可生产', '重画']
    : action === 'confirm_sample' ? detail.orderType === '大货' ? ['入库发货'] : ['入库发货', '确认做大货', '重新做']
    : action === 'confirm_remake' ? ['可以重新提供样品', '确认退货'] : []
  const resultKey = action === 'confirm_cad' ? 'cadResult' : action === 'confirm_remake' ? 'remakeResult' : 'sampleResult'
  const attachments = action === 'confirm_cad' || action === 'submit_cad' ? detail.cadImages ?? []
    : action === 'submit_mold_photos' ? detail.moldImages ?? []
    : ['confirm_sample', 'confirm_remake'].includes(action) ? [...(detail.sampleImages ?? []), ...(detail.moldImages ?? [])] : action === 'submit_sample_photos' ? detail.sampleImages ?? [] : []
  const media = action === 'submit_sample_photos' || action === 'submit_mold_photos'
  const voidRequest = action === 'void' && (detail.designSalesperson || detail.status !== '待指派跟单员')
  const submitLabel = action === 'confirm_mold' ? '确认版种影像' : action === 'submit_cad' ? '提交CAD图' : media ? '提交影像' : action === 'withdraw_submission' ? '确认撤回' : action === 'confirm_void' ? '同意作废' : action === 'void' ? (detail.designSalesperson || detail.status === '待指派跟单员' ? '直接作废' : '申请作废') : options.length > 0 ? result ? `提交：${optionLabel(result)}` : '提交处理结果' : '提交'
  return <div className="space-y-4">
    {action === 'void' && detail.designSalesperson && <p className="rounded-control bg-danger-surface p-3 text-sm text-danger">确认后立即作废，无需跟单再次确认。原单资料、工费和合同记录保留。</p>}
    {action === 'confirm_mold' && <ProductionMoldConfirmation detail={detail} />}
    {voidRequest && <label className="block space-y-2 text-sm">作废原因 <span className="text-danger">*</span><textarea aria-label="作废原因" value={reason} onChange={(event) => setReason(event.target.value)} className="block min-h-24 w-full rounded-control border border-border p-3" /></label>}
    {action === 'withdraw_submission' && <label className="block space-y-2 text-sm">撤回理由 <span className="text-danger">*</span><textarea aria-label="撤回理由" maxLength={4000} value={reason} onChange={(event) => setReason(event.target.value)} className="block min-h-24 w-full rounded-control border border-border p-3" /></label>}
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
    {(result === '重画' || result === '确认退货') && <label className="block space-y-2 text-sm">原因 <span className="text-danger">*</span><textarea aria-label="原因" maxLength={4000} value={reason} onChange={(event) => setReason(event.target.value)} className="block min-h-24 w-full rounded-control border border-border p-3" /></label>}
    {result === '确认做大货' && <label className="block space-y-2 text-sm">大货数量 <span className="text-danger">*</span><input aria-label="大货数量" type="number" min="1" step="1" value={quantity} onChange={(event) => setQuantity(event.target.value)} className="block h-11 w-full rounded-control border border-border px-3" /></label>}
    {result === '确认做大货' && <><ProductionBulkMoldChoice value={needsMold} busy={busy} onChange={setNeedsMold} /><ProductionProductImagesChoice value={needsProductImages} busy={busy} onChange={setNeedsProductImages} /></>}
    <div className="sticky bottom-0 flex justify-end border-t border-border bg-surface py-3"><UiButton disabled={busy || (action === 'withdraw_submission' && !reason.trim())} variant={action === 'void' || action === 'confirm_void' ? 'danger' : action === 'withdraw_submission' ? 'warning' : resultTone(result)} onClick={() => onPrepare({ action, ...(voidRequest ? { reason: reason.trim() } : {}), ...(action === 'withdraw_submission' ? { reason: reason.trim() } : {}), ...(options.length ? { [resultKey]: result, reason: reason.trim(), ...(result === '确认做大货' ? { orderQuantity: Number(quantity), needsMold, needsProductImages } : {}) } : {}) })}>{submitLabel}</UiButton></div>
  </div>
}
