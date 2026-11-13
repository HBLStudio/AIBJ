import { productionFieldValue, type ProductionListRecord } from './productionWorkspaceTypes'
import { formatBeijingDateTime } from './dateTime'
import { workspaceStatusText } from './workspaceStatusColumn'

export const productionHiddenSku = '******'
export const productionHiddenSkuHint = '待下单后显示'
const skuText = (value: string | null | undefined) => value?.trim() ? value : '—'

export function productionSkuLines(record: ProductionListRecord): [string, string] {
  return [skuText(record.businessSku), record.followerSkuHidden ? productionHiddenSku : skuText(record.followerSku)]
}

/** Display, readonly viewer and clipboard agree; filtering/sorting keep their existing raw values. */
export function productionCellDisplayValue(field: string, record: ProductionListRecord) {
  if (field === 'status') return workspaceStatusText(productionFieldValue(field, record), record.relatedQuoteAmbiguous ? '关联工费记录不唯一' : record.orderStatus)
  if (field === 'sku') return productionSkuLines(record).join('\n')
  if (field === 'followerSku') return record.followerSkuHidden ? `${productionHiddenSku}\n${productionHiddenSkuHint}` : skuText(record.followerSku)
  if (field === 'pushedAt') return formatBeijingDateTime(record.pushedAt) || '—'
  return productionFieldValue(field, record)
}
