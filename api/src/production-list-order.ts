import type { Pool } from 'pg'
import { z } from 'zod'
import { productionListFieldVisible, productionListRestrictedFields } from '../../shared/production-list-fields.js'
import { parseColumnSortRules, type ColumnFilterExpression, type ParsedColumnSortRule } from './list-column-filters.js'
import { productionSortExpressions } from './production-order-list-query.js'
import { productionRoleDefaultOrderSql } from './production-pushed-at.js'
import { canCreateProductionOrder, canFollowProductionOrder } from './production-order-access.js'
import { getPolicyActionKeys, type PermissionSession } from './permission-policies.js'
import { getProductionSameOwnerPolicy } from './production-same-owner-access.js'
import { productionVisibleListExpressions } from './production-same-owner-list-policy.js'

export const productionExportListOrderSchema = z.object({
  sorts: z.array(z.object({ field: z.string().min(1).max(100), direction: z.enum(['asc', 'desc']) }).strict()).max(3),
  personalView: z.boolean(),
}).strict()

export class ProductionExportOrderError extends Error {
  constructor(readonly code: string, readonly status: number) { super(code) }
}

export function productionListOrderSql(input: {
  sorts: ParsedColumnSortRule[]
  roles: ReadonlySet<string>
  personalView: boolean
  baseCanSeeSupplier: boolean
  columns: Record<string, ColumnFilterExpression>
}) {
  const { sorts, roles, personalView, baseCanSeeSupplier, columns } = input
  if (!sorts.length) return productionRoleDefaultOrderSql(roles, personalView)
  return `${sorts.map((rule) => `${!baseCanSeeSupplier && (productionListRestrictedFields.has(rule.field) || ['sku', 'followerSku'].includes(rule.field)) ? columns[rule.field].expression : productionSortExpressions[rule.field]} ${rule.direction === 'asc' ? 'ASC' : 'DESC'} NULLS LAST`).join(', ')}, po.id ${sorts[sorts.length - 1]?.direction === 'asc' ? 'ASC' : 'DESC'}`
}

export async function productionExportOrderSql(input: {
  pool: Pool
  session: PermissionSession
  roles: Iterable<string>
  listOrder: unknown
  values: Array<string | number | string[]>
}) {
  // Existing callers without list context retain their explicitly supplied order.
  if (input.listOrder === undefined) return null
  const parsed = productionExportListOrderSchema.safeParse(input.listOrder)
  if (!parsed.success) throw new ProductionExportOrderError('invalid_production_sort_field', 400)
  if (parsed.data.sorts.some((rule) => !Object.hasOwn(productionSortExpressions, rule.field))) {
    throw new ProductionExportOrderError('invalid_production_sort_field', 400)
  }
  const sorts = parseColumnSortRules(JSON.stringify(parsed.data.sorts), undefined, undefined, productionSortExpressions)
  if (!sorts) throw new ProductionExportOrderError('invalid_production_sort_field', 400)
  const roles = new Set(input.roles)
  const baseCanSeeSupplier = roles.has('super_admin') || roles.has('workspace_reader') || roles.has('workspace_editor') || !roles.has('sales')
  let sameOwnerSql = 'FALSE'
  let canUseSameOwnerFields = false
  if (!baseCanSeeSupplier && sorts.length) {
    const actionKeys = await getPolicyActionKeys(input.pool, input.session, 'production')
    const policy = await getProductionSameOwnerPolicy(input.pool, input.session, roles, actionKeys)
    canUseSameOwnerFields = Boolean(policy) || canCreateProductionOrder(roles) && canFollowProductionOrder(roles)
      && actionKeys.has('production.order.edit_sales') && actionKeys.has('production.order.edit_follower')
    if (canUseSameOwnerFields && input.session?.unionId) {
      input.values.push(input.session.unionId)
      const owner = `$${input.values.length}`
      sameOwnerSql = `(po.salesperson_union_id = ${owner} AND COALESCE(NULLIF(po.handler_union_id, ''), NULLIF(po.payload->>'handlerId', '')) = ${owner})`
    }
  }
  if (sorts.some((rule) => !productionListFieldVisible(rule.field, baseCanSeeSupplier || canUseSameOwnerFields))) {
    throw new ProductionExportOrderError('production_supplier_forbidden', 403)
  }
  return productionListOrderSql({ sorts, roles, personalView: parsed.data.personalView, baseCanSeeSupplier, columns: productionVisibleListExpressions(baseCanSeeSupplier, sameOwnerSql) })
}
