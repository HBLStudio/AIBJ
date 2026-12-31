import { newGridRow, gridColumns, gridAttachmentColumns, type GridRow } from './productionOrderGridModel'
import { productionPayloadText, type ProductionDetail, type ProductionListRecord } from './productionWorkspaceTypes'

export function canCopyProduction(record: ProductionListRecord, roles: string[], unionId?: string | null) {
  return roles.includes('sales') && Boolean(unionId) && record.salesperson?.unionId === unionId
}

export async function productionCopyRow(detail: ProductionDetail, signal?: AbortSignal): Promise<GridRow> {
  const row = newGridRow()
  for (const { key } of gridColumns) {
    if (['orderType', 'needsCadConfirmation', 'needsProductImages', 'needsMold', 'handlerId', 'salePrice'].includes(key)) continue
    const value = detail[key as keyof ProductionDetail]
    if (typeof value === 'string' || typeof value === 'number') Object.assign(row, { [key]: String(value) })
  }
  row.mabangOrder = productionPayloadText(detail.payload, 'mabangOrder') || detail.mabangOrder || productionPayloadText((detail.payload as { fields?: unknown } | null)?.fields, '马帮订单')
  row.sku = detail.businessSku ?? detail.sku ?? ''
  row.productionRequirements = detail.businessRequirements ?? detail.productionRequirements ?? ''
  row.orderType = detail.orderType ? [detail.orderType] : []
  row.needsCadConfirmation = detail.needsCadConfirmation ?? null
  row.needsProductImages = detail.orderType === '串珠款' ? false : detail.needsProductImages ?? null
  row.needsMold = detail.needsMold ?? null
  row.handlerId = detail.handler?.unionId ?? ''
  row.salePrice = detail.salePrice ? String(detail.salePrice.amount) : ''
  row.saleCurrency = detail.salePrice?.currency ?? detail.saleCurrency ?? row.saleCurrency
  for (const { slot } of gridAttachmentColumns) {
    for (const attachment of detail[slot] ?? []) {
      const response = await fetch(attachment.url, { credentials: 'same-origin', signal })
      if (!response.ok) throw new Error('复制附件失败，请重试。')
      const blob = await response.blob()
      row.attachments!.push({ slot, file: new File([blob], attachment.name, { type: attachment.contentType || blob.type }) })
    }
  }
  return row
}
