import { newGridRow, gridColumns, type GridRow } from './productionOrderGridModel'
import type { ProductionDetail, ProductionListRecord } from './productionWorkspaceTypes'

export function canCopyProduction(record: ProductionListRecord, roles: string[], unionId?: string | null) {
  return roles.includes('sales') && Boolean(unionId) && record.salesperson?.unionId === unionId
    && record.status === '待指派跟单员' && !record.voided && !record.complete
}

export async function productionCopyRow(detail: ProductionDetail): Promise<GridRow> {
  const row = newGridRow()
  for (const { key } of gridColumns) {
    if (['orderType', 'needsCadConfirmation', 'needsMold', 'handlerId', 'salePrice'].includes(key)) continue
    const value = detail[key as keyof ProductionDetail]
    if (typeof value === 'string' || typeof value === 'number') Object.assign(row, { [key]: String(value) })
  }
  row.sku = detail.businessSku ?? detail.sku ?? ''
  row.productionRequirements = detail.businessRequirements ?? detail.productionRequirements ?? ''
  row.orderType = detail.orderType ? [detail.orderType] : []
  row.needsCadConfirmation = detail.needsCadConfirmation ?? null
  row.needsMold = detail.needsMold ?? null
  row.handlerId = detail.handler?.unionId ?? ''
  row.salePrice = detail.salePrice ? String(detail.salePrice.amount) : ''
  row.saleCurrency = detail.salePrice?.currency ?? detail.saleCurrency ?? row.saleCurrency
  for (const slot of ['productImages', 'customerLogos', 'dxfFiles', 'packagingImages', 'cadImages'] as const) {
    for (const attachment of detail[slot] ?? []) {
      const response = await fetch(attachment.url, { credentials: 'same-origin' })
      if (!response.ok) throw new Error('复制附件失败，请重试。')
      const blob = await response.blob()
      row.attachments!.push({ slot, file: new File([blob], attachment.name, { type: attachment.contentType || blob.type }) })
    }
  }
  return row
}
