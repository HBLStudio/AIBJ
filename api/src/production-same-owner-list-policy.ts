import { productionListRestrictedFields } from '../../shared/production-list-fields.js'
import type { ColumnFilterExpression } from './list-column-filters.js'
import { productionColumnFilterExpressions, productionBusinessSkuSql, productionFollowerSkuSql, productionStatusSql } from './production-order-list-query.js'
import type { ProductionSameOwnerPolicy } from './production-same-owner-access.js'

export function productionVisibleListExpressions(canSeeSupplier: boolean, sameOwnerSql: string) {
  if (canSeeSupplier) return productionColumnFilterExpressions as Record<string, ColumnFilterExpression>
  const visibleFollower = `CASE WHEN ${sameOwnerSql} OR current_pq.contract_status IN ('已下发', '已变更') THEN ${productionFollowerSkuSql} ELSE '' END`
  const visibleSku = `COALESCE(NULLIF(${visibleFollower}, ''), ${productionBusinessSkuSql})`
  return Object.fromEntries(Object.entries(productionColumnFilterExpressions).map(([field, spec]) => [field, {
    ...spec,
    expression: field === 'followerSku' ? visibleFollower : field === 'sku' ? visibleSku
      : productionListRestrictedFields.has(field) ? `CASE WHEN ${sameOwnerSql} THEN ${spec.expression} END` : spec.expression,
  }])) as Record<string, ColumnFilterExpression>
}

const todoActionStages: Record<string, string> = {
  confirm_order: '待指派跟单员', submit_cad: '待提交CAD', confirm_cad: '待确认CAD',
  confirm_supplier: '待确认供应商', submit_mold_photos: '待提交模具影像',
  confirm_mold: '待确认模具影像', submit_sample_photos: '待提交样品图',
  confirm_sample: '待确认样品', confirm_remake: '待重新做判断', confirm_void: '待确认作废',
}

export function productionSameOwnerTodoSql(policy: ProductionSameOwnerPolicy, alias = 'po') {
  const statuses = Object.entries(todoActionStages).filter(([action]) => policy?.actionKeys.has(`production.${action}`)).map(([, status]) => `'${status}'`)
  const pauseBranches: string[] = []
  if (policy?.actionKeys.has('production.confirm_pause')) pauseBranches.push(`COALESCE(${alias}.pause_status, '') = '待确认暂停'`)
  if (policy?.actionKeys.has('production.confirm_resume')) pauseBranches.push(`COALESCE(${alias}.pause_status, '') = '待确认启用'`)
  const normal = statuses.length ? `(COALESCE(${alias}.pause_status, '') NOT IN ('待确认暂停', '已暂停', '待确认启用') AND ${productionStatusSql(alias)} IN (${statuses.join(', ')}))` : ''
  const parts = [normal, ...(pauseBranches.length ? [`((${pauseBranches.join(' OR ')}) AND COALESCE(${alias}.workflow_status, '') NOT IN ('已结单', '已完成', '已作废', '待确认作废'))`] : [])].filter(Boolean)
  return parts.length ? `(${parts.join(' OR ')})` : 'FALSE'
}
