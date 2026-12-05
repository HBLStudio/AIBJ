import type { ProductionListRecord } from './productionWorkspaceTypes'
import { productionHiddenSku, productionHiddenSkuHint, productionSkuLines } from './productionSkuDisplay'
import { HighlightedText } from './SearchHighlight'

export function ProductionSkuCell({ record, combined = false }: { record: ProductionListRecord; combined?: boolean }) {
  if (combined) return <span className="flex min-w-0 flex-col gap-1 font-medium text-[#40525b]">
    {productionSkuLines(record).map((text, index) => {
      const owner = index === 0 ? 'business' : 'follower'
      const label = index === 0 ? '业务 SKU' : '跟单 SKU'
      return <span key={owner} data-production-sku-owner={owner} className="block min-w-0 max-w-full self-start rounded px-1.5 py-0.5" title={`${label}：${text}`} aria-label={`${label}：${text}`} style={{ backgroundColor: `var(--production-header-${index === 0 ? 'sales' : 'follower'}-bg)`, color: `var(--production-header-${index === 0 ? 'sales' : 'follower'}-ink)` }}>
        <span data-production-sku-line={owner} className="line-clamp-2 min-w-0 flex-1 whitespace-pre-wrap break-all leading-4" style={{ WebkitLineClamp: 'var(--production-sku-lines, 2)' }}><HighlightedText text={text} field="sku" /></span>
      </span>
    })}
  </span>
  if (record.followerSkuHidden) return <span className="block min-w-0 leading-5">
    <span className="block">{productionHiddenSku}</span>
    <span className="block whitespace-normal break-words text-xs text-[#b91c1c]">{productionHiddenSkuHint}</span>
  </span>
  return <span className="block truncate" title={record.followerSku || undefined}>{record.followerSku?.trim() ? <HighlightedText text={record.followerSku} field="followerSku" /> : '—'}</span>
}
