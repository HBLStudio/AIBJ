import type { ProductionListRecord } from './productionWorkspaceTypes'
import { productionHiddenSku, productionHiddenSkuHint, productionSkuLines } from './productionSkuDisplay'

export function ProductionSkuCell({ record, combined = false }: { record: ProductionListRecord; combined?: boolean }) {
  if (combined) return <span className="block min-w-0 font-medium leading-5 text-[#40525b]">
    {productionSkuLines(record).map((text, index) => <span key={index} data-production-sku-line={index === 0 ? 'business' : 'follower'} className="block truncate" title={`${index === 0 ? '业务 SKU' : '跟单 SKU'}：${text}`}>{text}</span>)}
  </span>
  if (record.followerSkuHidden) return <span className="block min-w-0 leading-5">
    <span className="block">{productionHiddenSku}</span>
    <span className="block whitespace-normal break-words text-xs text-[#b91c1c]">{productionHiddenSkuHint}</span>
  </span>
  return <span className="block truncate" title={record.followerSku || undefined}>{record.followerSku?.trim() ? record.followerSku : '—'}</span>
}
