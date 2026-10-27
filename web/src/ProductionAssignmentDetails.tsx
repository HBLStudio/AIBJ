import { SALE_CURRENCIES } from '../../shared/currencies'
import { ProductionTaskUpload } from './ProductionCurrentTask'
import type { ProductionDetail } from './productionWorkspaceTypes'
import type { useProductionAssignmentDetails } from './useProductionAssignmentDetails'

export function ProductionAssignmentDetails({ draft, detail, busy }: { draft: ReturnType<typeof useProductionAssignmentDetails>; detail: ProductionDetail; busy: boolean }) {
  const { values, update } = draft
  const inputClass = 'mt-1 h-9 w-full rounded-control border border-border bg-surface px-3'
  return <fieldset disabled={busy} className="space-y-3 border-t border-border pt-4" aria-label="业务补充资料">
    <legend className="px-1 text-sm font-semibold text-ink">业务补充资料（选填）</legend>
    <div className="grid gap-3 text-sm md:grid-cols-2">
      <label>马帮订单<input maxLength={200} value={values.mabangOrder} onChange={(e) => update('mabangOrder', e.target.value)} className={inputClass} /></label>
      <label>预计大货数量<input type="number" min="0" step="any" value={values.expectedQuantity} onChange={(e) => update('expectedQuantity', e.target.value)} className={inputClass} /></label>
      <div><label htmlFor="assignment-sale-price">售价（{values.saleCurrency}）</label><div className="flex gap-2"><input id="assignment-sale-price" type="number" min="0" step="any" value={values.salePrice} onChange={(e) => update('salePrice', e.target.value)} className={inputClass} /><select aria-label="售价单位" value={values.saleCurrency} onChange={(e) => update('saleCurrency', e.target.value)} className="mt-1 h-9 rounded-control border border-border bg-surface px-2">{SALE_CURRENCIES.map((currency) => <option key={currency}>{currency}</option>)}</select></div></div>
      <label>收取客户的版费（RMB）<input type="number" min="0" step="any" value={values.customerVersionFee} onChange={(e) => update('customerVersionFee', e.target.value)} className={inputClass} /></label>
      <label className="md:col-span-2">备注<textarea aria-label="备注" maxLength={8000} value={values.remark} onChange={(e) => update('remark', e.target.value)} className="mt-1 min-h-20 w-full rounded-control border border-border bg-surface px-3 py-2" /></label>
      {(['customerLogos', 'dxfFiles'] as const).map((slot) => <div key={slot} className="min-w-0 space-y-2">
        <ProductionTaskUpload label={slot === 'customerLogos' ? '客户 Logo' : '镭射 DXF 文件'} accept={slot === 'customerLogos' ? 'image/*' : '.dxf'} files={draft.files[slot]} disabled={busy} onAdd={(files) => draft.addFiles(slot, files)} onRemove={(index) => draft.removeFile(slot, index)} />
        {Boolean(detail[slot]?.length) && <ul aria-label={slot === 'customerLogos' ? '已保存的客户 Logo' : '已保存的镭射 DXF 文件'} className="space-y-1 text-xs">{detail[slot]?.map((file) => <li key={file.fileToken} className="min-w-0"><a className="block truncate text-brand underline" href={file.url} title={file.name} target="_blank" rel="noreferrer">{file.name}</a></li>)}</ul>}
      </div>)}
    </div>
    <p className="text-xs text-muted">客户 Logo 仅支持图片，DXF 仅支持 .dxf；每类最多 10 个，附件合计不超过 16MB。</p>
    {draft.error && <p role="alert" className="text-sm text-danger">{draft.error}</p>}
  </fieldset>
}
