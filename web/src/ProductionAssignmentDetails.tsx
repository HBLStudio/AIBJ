import type { ReactNode } from 'react'
import { AlertCircle, CheckCircle2, LockKeyhole } from 'lucide-react'
import { SALE_CURRENCIES } from '../../shared/currencies'
import { ProductionAssignmentAttachments } from './ProductionAssignmentAttachments'
import { ProductionRequirementsTextarea } from './ProductionRequirementsTextarea'
import type { ProductionAssignmentFields } from './ProductionConfirmOrderDialog'
import { productionPayloadText, type ProductionDetail } from './productionWorkspaceTypes'
import type { useProductionAssignmentDetails } from './useProductionAssignmentDetails'

function Section({ title, badge, children }: { title: string; badge?: ReactNode; children: ReactNode }) {
  return <section className="min-w-0 rounded-lg border border-[#e5eceb] bg-white"><div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#edf1f2] px-3.5 py-2.5"><div><h3 className="text-sm font-semibold text-[#30434a]">{title}</h3></div>{badge}</div><div className="min-w-0 p-3.5">{children}</div></section>
}

export function ProductionAssignmentDetails({ draft, detail, busy, fields, sku, onSkuChange, productionRequirements, onProductionRequirementsChange }: {
  draft: ReturnType<typeof useProductionAssignmentDetails>; detail: ProductionDetail; busy: boolean; fields: ProductionAssignmentFields
  sku: string; onSkuChange: (value: string) => void; productionRequirements: string; onProductionRequirementsChange: (value: string) => void
}) {
  const { values, update } = draft
  const inputClass = 'mt-2 h-11 w-full min-w-0 rounded-lg border border-[#cbdad5] bg-white px-3 text-sm text-[#30434a] outline-none focus:border-[#087f68] focus:ring-2 focus:ring-[#087f68]/10'
  const textareaClass = 'mt-2 w-full rounded-lg border border-[#cbdad5] bg-white px-3 py-2.5 text-sm leading-6 text-[#30434a] outline-none focus:border-[#087f68] focus:ring-2 focus:ring-[#087f68]/10'
  const labelClass = 'block min-w-0 text-sm text-[#52645c]'
  const quoteId = productionPayloadText(detail.payload, 'quoteId')
  const complete = fields.completed === fields.total
  return <div className="min-w-0 space-y-4">
    {quoteId && <section aria-label="关联报价" className="flex min-w-0 items-center gap-3 rounded-lg border border-[#cce9df] bg-[#f1faf6] px-3 py-2.5">{detail.productImages?.[0]?.url && <img src={detail.productImages[0].url} alt="关联报价产品图" className="size-11 shrink-0 rounded-md border border-white object-cover" />}<div className="min-w-0"><p className="text-xs text-[#607078]">关联报价</p><p className="truncate font-mono text-sm font-semibold text-[#1f5f46]">{quoteId}</p><p className="truncate text-xs text-[#52645c]">{sku || '未填写 SKU'} · {productionPayloadText(detail.payload, 'style') || '未填写款式'}</p></div></section>}
    <Section title="订单信息" badge={<span className={`flex items-center gap-1 text-xs ${complete ? 'text-[#087f68]' : 'text-[#8a5b13]'}`}>{complete ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}必填 {fields.completed}/{fields.total}</span>}>
      <div className="grid gap-3 md:grid-cols-2">
        <label className={labelClass}>业务 SKU<input aria-label="业务 SKU" maxLength={200} value={sku} onChange={(e) => onSkuChange(e.target.value)} className={inputClass} placeholder="选填" /></label>
        <label className={labelClass}>马帮订单<input maxLength={200} value={values.mabangOrder} onChange={(e) => update('mabangOrder', e.target.value)} className={inputClass} placeholder="选填" /></label>
        {([['style', '款式'], ['material', '材质']] as const).map(([key, label]) => <div key={key} className={labelClass}><span>{label}</span><span className="ml-1 inline-flex items-center gap-1 rounded-full bg-[#dff3eb] px-1.5 py-0.5 text-[11px] font-medium text-[#087f68]"><LockKeyhole size={11} aria-hidden="true" />只读{quoteId ? ' · 来自关联报价' : ''}</span><div role="textbox" aria-label={label} aria-readonly="true" tabIndex={0} className="mt-2 flex h-11 min-w-0 items-center gap-2 rounded-lg border border-dashed border-[#9ccfbd] bg-[#f1faf6] px-3 text-sm text-[#36564b]"><LockKeyhole size={15} className="shrink-0 text-[#087f68]" aria-hidden="true" /><span className="truncate">{productionPayloadText(detail.payload, key) || detail[key] || (quoteId ? '关联报价未填写' : '未填写')}</span></div></div>)}
        {fields.orderType}{fields.urgency}{fields.quantity}
        <label className={labelClass}>预计大货数量<input type="number" min="0" step="any" value={values.expectedQuantity} onChange={(e) => update('expectedQuantity', e.target.value)} className={inputClass} placeholder="选填" /></label>
      </div>
    </Section>
    <Section title="流程与费用">
      <div className="space-y-4"><div className="rounded-lg border border-[#e2ebe7] bg-[#fbfdfc] p-3"><h4 className="text-sm font-semibold text-[#30434a]">流程节点</h4><div className="mt-3 grid gap-3 md:grid-cols-2">{fields.cad}{fields.mold}<div className="md:col-span-2">{fields.handler}</div></div></div>
        <div className="rounded-lg border border-[#e2ebe7] bg-[#fbfdfc] p-3"><div className="flex items-center justify-between gap-2"><div><h4 className="text-sm font-semibold text-[#30434a]">客户费用</h4></div><span className="rounded-full bg-[#eef5f2] px-2 py-0.5 text-[11px] text-[#607078]">选填</span></div><div className="mt-3 grid gap-3 md:grid-cols-2">
          <div className={labelClass}><label htmlFor="assignment-sale-price">售价（{values.saleCurrency}）</label><div className="flex gap-2"><input id="assignment-sale-price" type="number" min="0" step="any" value={values.salePrice} onChange={(e) => update('salePrice', e.target.value)} className={inputClass} placeholder="请输入金额" /><select aria-label="售价单位" value={values.saleCurrency} onChange={(e) => update('saleCurrency', e.target.value)} className="mt-2 h-11 w-24 shrink-0 rounded-lg border border-[#cbdad5] bg-white px-2 text-sm text-[#30434a]">{SALE_CURRENCIES.map((currency) => <option key={currency}>{currency}</option>)}</select></div></div>
          <label className={labelClass}>收取客户的版费（RMB）<input type="number" min="0" step="any" value={values.customerVersionFee} onChange={(e) => update('customerVersionFee', e.target.value)} className={inputClass} placeholder="请输入金额" /></label>
        </div></div>
      </div>
    </Section>
    <Section title="生产说明"><div className="space-y-3">
      <label className={labelClass}>生产要求（业务填写）<ProductionRequirementsTextarea value={productionRequirements} onChange={onProductionRequirementsChange} className={textareaClass} /></label>
      <label className={labelClass}>报价明细<textarea aria-label="报价明细" maxLength={8000} rows={3} value={values.quoteDetails} onChange={(e) => update('quoteDetails', e.target.value)} className={textareaClass} placeholder="选填" /></label>
      <label className={labelClass}>备注<textarea aria-label="备注" maxLength={8000} rows={2} value={values.remark} onChange={(e) => update('remark', e.target.value)} className={textareaClass} placeholder="选填" /></label>
    </div></Section>
    <Section title="附件"><ProductionAssignmentAttachments draft={draft} detail={detail} busy={busy} /></Section>
    {draft.error && <p role="alert" className="text-sm text-danger">{draft.error}</p>}
  </div>
}
