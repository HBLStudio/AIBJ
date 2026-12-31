import { AlertCircle, CheckCircle2, ChevronRight, CircleDashed } from 'lucide-react'
import { productionBatchSubmitInput, validateProductionBatchSubmit, type ProductionBatchSubmitItem } from './productionBatchSubmit'
import { productionListActionSummary, productionRemakeResultLabel } from './productionListAction'
import { ProductionListAttachments } from './ProductionListAttachments'
import { UiButton } from './UiButton'
import { ProductionBulkMoldChoice } from './ProductionBulkMoldChoice'
import { ProductionProductImagesChoice } from './ProductionProductImagesChoice'
import { productionRowActionLabel } from './productionRowAction'

export function ProductionBatchSubmitCard({ item, busy, onChange, onOpen }: {
  item: ProductionBatchSubmitItem; busy: boolean; onChange: (patch: Partial<ProductionBatchSubmitItem>) => void; onOpen: () => void
}) {
  const plan = item.plan
  const input = plan ? productionBatchSubmitInput(plan, item.result, item.reason, item.quantity, item.needsMold ?? null, item.needsProductImages ?? null) : null
  const validation = plan ? validateProductionBatchSubmit(plan, input!) : null
  const message = item.error || (plan && !plan.options.length ? validation : null)
  const success = item.state === 'success'
  const resubmit = plan?.task.action === 'resubmit'
  const needsInput = Boolean(validation || item.error)
  const Icon = success ? CheckCircle2 : needsInput ? AlertCircle : CircleDashed
  const tone = success ? 'bg-brand-surface text-brand' : needsInput ? 'bg-warning-surface text-warning' : 'bg-surface-muted text-muted'
  const attachments = plan && ['confirm_cad', 'submit_cad'].includes(plan.task.action) ? plan.detail.cadImages
    : plan?.task.action === 'confirm_mold' ? plan.detail.moldImages
    : plan?.task.action === 'confirm_supplier' ? plan.detail.finalConfirmationImages
    : plan && ['confirm_sample', 'confirm_remake'].includes(plan.task.action) ? [...(plan.detail.sampleImages ?? []), ...(plan.detail.moldImages ?? [])] : []
  const label = item.businessId || '记录编号：' + item.id
  return <section role="region" aria-label={'生产单 ' + (item.businessId || item.id)} className={'overflow-hidden rounded-xl border bg-surface ' + (success ? 'border-brand/25' : 'border-border')}>
    <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 px-4 py-3">
      <div className="min-w-0 flex-1"><p className="font-semibold text-ink [overflow-wrap:anywhere]">{label}</p><p className="mt-0.5 text-sm text-muted [overflow-wrap:anywhere]">{item.sku || '未填写 SKU'}</p></div>
      <span className={'inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ' + tone}><Icon size={14} />{success ? resubmit ? '再次提交成功' : '提交成功' : needsInput ? resubmit ? '待重试' : plan ? '待补充' : '暂不可提交' : '可提交'}</span>
    </header>
    <div className="space-y-3 px-4 py-3">
      <div className="flex items-start gap-3">
        {Boolean(attachments?.length) && <div aria-label="本环节附件" className="h-20 w-28 shrink-0 overflow-hidden rounded-lg border border-border bg-surface-muted"><ProductionListAttachments files={attachments!} download={false} /></div>}
        <div className="min-w-0 flex-1 space-y-1.5 text-sm leading-6 [overflow-wrap:anywhere]">
          <p className="font-medium text-ink">{plan?.task ? productionRowActionLabel(plan.task) : '无法按当前环节提交生产单'}</p>
          {plan?.task.action === 'confirm_order' && <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-muted"><div>订单类型 <span className="text-ink">{String(input!.orderType || '未填写')}</span></div><div>下单数量 <span className="text-ink">{Number.isFinite(input!.orderQuantity) ? String(input!.orderQuantity) : '未填写'}</span></div><div className="col-span-2">跟单员 <span className="text-ink">{plan.detail.handler?.name || '未填写'}</span></div></dl>}
          {plan?.task.action === 'confirm_order' && <p className="text-muted">{input!.needsCadConfirmation === undefined ? '需要确认CAD图未填写' : input!.needsCadConfirmation ? '需要确认CAD图' : '无需确认CAD图'} · {input!.needsProductImages === undefined ? '是否需要提供产品影像未填写' : input!.needsProductImages ? '需要提供产品影像' : '无需提供产品影像'} · {input!.needsMold === undefined ? '是否确认版种未填写' : input!.needsMold ? '需要确认版种' : '无需确认版种'}</p>}
          {plan?.task.action === 'confirm_supplier' && <p className="text-muted">供应商：{String(input!.supplier || '未填写')} · 报价员：{plan.detail.quoter?.name || '未填写'}</p>}
          {plan?.task.action === 'submit_cad' && <p className="text-muted">提交已保存的CAD图，共 {plan.detail.cadImages?.length ?? 0} 个附件</p>}
          {plan && !success && !validation && plan.task.action !== 'confirm_order' && <p className="text-muted">{productionListActionSummary(input!, plan.detail)}</p>}
          {resubmit && item.resubmissionPending && !success && <p className="text-muted">提交结果尚未确认，本次将核对原提交；如已生成新单，不会再按当前资料重复创建。</p>}
          {message && !success && <p role="alert" className="text-danger">{message}</p>}
        </div>
      </div>
      {plan && !success && <fieldset disabled={busy} className="space-y-3">
        {plan.options.length > 0 && <label className="flex flex-wrap items-center gap-3 text-sm font-medium text-ink">确认结果<select aria-label={'确认结果 ' + (plan.detail.businessId || item.id)} value={item.result} onChange={event => onChange({ result: event.target.value, needsMold: null, needsProductImages: null, error: undefined })} className="h-10 min-w-40 rounded-control border border-border bg-surface px-3 font-normal"><option value="">请选择</option>{plan.options.map(option => <option key={option} value={option}>{productionRemakeResultLabel(option)}</option>)}</select></label>}
        {['重画', '确认退货', '退回重交影像'].includes(item.result) && <label className="block text-sm">{item.result === '退回重交影像' ? '退回原因' : '原因'}<textarea aria-label={(item.result === '退回重交影像' ? '退回原因 ' : '原因 ') + (plan.detail.businessId || item.id)} maxLength={4000} value={item.reason} onChange={event => onChange({ reason: event.target.value })} className="mt-1.5 block w-full rounded-control border border-border p-2" /></label>}
        {item.result === '确认做大货' && <label className="flex flex-wrap items-center gap-3 text-sm">大货数量<input aria-label={'大货数量 ' + (plan.detail.businessId || item.id)} type="number" min="1" step="1" value={item.quantity} onChange={event => onChange({ quantity: event.target.value })} className="h-10 w-40 rounded-control border border-border px-3" /></label>}
        {item.result === '确认做大货' && <ProductionBulkMoldChoice value={item.needsMold ?? null} busy={busy} onChange={value => onChange({ needsMold: value, error: undefined })} />}
        {item.result === '确认做大货' && <ProductionProductImagesChoice value={item.needsProductImages ?? null} busy={busy} onChange={value => onChange({ needsProductImages: value, error: undefined })} />}
        <div className="flex items-center justify-between gap-3 border-t border-border/70 pt-3"><span className="text-xs leading-5 text-muted">{resubmit && needsInput ? '同次重试会核对已生成的新单' : needsInput ? '可直接打开本单，补齐资料并提交' : '沿用本单已保存资料'}</span><UiButton size="sm" className="shrink-0" onClick={onOpen}>{resubmit && needsInput ? '单独重试' : needsInput ? '补充并提交' : '单独办理'}<ChevronRight size={14} /></UiButton></div>
      </fieldset>}
    </div>
  </section>
}
