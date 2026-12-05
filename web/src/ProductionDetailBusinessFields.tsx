import { SALE_CURRENCIES } from '../../shared/currencies'
import { ProductionAssignmentAttachments } from './ProductionAssignmentAttachments'
import { ProductionDetailSection } from './ProductionDetailSection'
import type { ProductionDetail } from './productionWorkspaceTypes'
import type { useProductionAssignmentDetails } from './useProductionAssignmentDetails'

export function ProductionDetailBusinessFields({ draft, detail, busy, followerOnly = false }: {
  draft: ReturnType<typeof useProductionAssignmentDetails>; detail: ProductionDetail; busy: boolean; followerOnly?: boolean
}) {
  const { values, update } = draft
  const inputClass = 'mt-2 h-11 w-full min-w-0 rounded-lg border border-border bg-white px-3 text-sm text-ink'
  return <>
    <ProductionDetailSection title={followerOnly ? '合同相关资料（跟单可修改）' : '业务补充资料'}>
      <fieldset disabled={busy} className="grid min-w-0 gap-3 md:grid-cols-2">
        <label className="min-w-0 text-sm">马帮单号<input className={inputClass} maxLength={200} value={values.mabangOrder} onChange={(event) => update('mabangOrder', event.target.value)} /></label>
        {!followerOnly && <label className="min-w-0 text-sm">预计大货数量<input className={inputClass} type="number" min="0" step="any" value={values.expectedQuantity} onChange={(event) => update('expectedQuantity', event.target.value)} /></label>}
        <label className="min-w-0 text-sm">客户售价<input className={inputClass} type="number" min="0" step="any" value={values.salePrice} onChange={(event) => update('salePrice', event.target.value)} /></label>
        <label className="min-w-0 text-sm">售价币种<select className={inputClass} value={values.saleCurrency} onChange={(event) => update('saleCurrency', event.target.value)}>{SALE_CURRENCIES.map((currency) => <option key={currency}>{currency}</option>)}</select></label>
        <label className="min-w-0 text-sm">客户版费（RMB）<input className={inputClass} type="number" min="0" step="any" value={values.customerVersionFee} onChange={(event) => update('customerVersionFee', event.target.value)} /></label>
        {(followerOnly ? [['remark', '业务备注']] as const : [['remark', '业务备注'], ['quoteDetails', '报价明细']] as const).map(([key, label]) => <label key={key} className="min-w-0 text-sm md:col-span-2">{label}<textarea aria-label={label} className="mt-2 w-full rounded-lg border border-border bg-white p-3 text-sm" maxLength={8000} rows={3} value={values[key]} onChange={(event) => update(key, event.target.value)} /></label>)}
      </fieldset>
    </ProductionDetailSection>
    <ProductionDetailSection title={followerOnly ? '产品图片（跟单可修改）' : '业务附件'}><ProductionAssignmentAttachments draft={draft} detail={detail} busy={busy} productOnly={followerOnly} /></ProductionDetailSection>
    {draft.error && <p role="alert" className="text-sm text-danger">{draft.error}</p>}
  </>
}
