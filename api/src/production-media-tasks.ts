import { hasProductionFollowerRole } from '../../shared/production-following.js'
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { PRODUCTION_MEDIA_KINDS, type ProductionMediaKind } from '../../shared/production-media-tasks.js'
import { productionVoidSql, productionWorkspaceVisibleSql } from '../../shared/production-workspace-views.js'
import { businessRecordIdExactSql, businessRecordIdJoin, businessRecordIdPrefixSql } from './business-record-ids.js'
import { escapeLikePattern, looksLikeFeishuRecordIdTerm, looksLikeUuidTerm } from '../../shared/workspace-search.js'
import { getSessionUser } from './feishu-auth.js'
import { parseListPage, parseWorkspaceSearchTerms } from './labor-list-query.js'
import { getPolicyActionKeys } from './permission-policies.js'
import { applyProductionVisibility, getProductionWorkspaceRoles, hasProductionWorkspaceAccess } from './production-order-access.js'
import { firstProductionImage } from './production-order-fields.js'
import { productionBusinessRequirementsSql, productionBusinessSkuSql, productionFollowerRequirementsSql, productionFollowerSkuSql, productionListFromSql, productionListFromSqlFor, productionListMabangOrderSql, productionListOrderTypeSql, productionStatusSql } from './production-order-list-query.js'
import { getProductionSameOwnerPolicy, type ProductionSameOwnerPolicy } from './production-same-owner-access.js'
import { testRecordListSql, testRecordScopeError, testRecordScopedListSql } from './test-record-scope.js'

/** Match the detail action's role, owner, policy and completion checks before pagination. */
export function productionMediaTasksSql(input: { kind: ProductionMediaKind; roles: Set<string>; actionKeys: Set<string>; me: string; sameOwnerPolicy?: ProductionSameOwnerPolicy }) {
  const admin = input.roles.has('super_admin')
  const status = productionStatusSql()
  const branches: string[] = []
  if (input.sameOwnerPolicy?.role === 'order_follower') {
    branches.push(`(po.salesperson_union_id = ${input.me} AND COALESCE(NULLIF(po.handler_union_id, ''), NULLIF(po.payload->>'handlerId', '')) = ${input.me}
      AND (${productionMediaTasksSql({ ...input, roles: new Set(['order_follower']), actionKeys: input.sameOwnerPolicy.actionKeys, sameOwnerPolicy: null })}))`)
  }
  if (input.kind !== 'mold' && input.actionKeys.has('production.submit_sample_photos') && (admin || hasProductionFollowerRole(input.roles))) {
    branches.push(`((${status}) = '待提交样品图'${admin ? '' : ` AND COALESCE(po.handler_union_id, NULLIF(po.payload->>'handlerId', '')) = ${input.me}`})`)
  }
  if (input.kind !== 'product' && input.actionKeys.has('production.submit_mold_photos') && (admin || hasProductionFollowerRole(input.roles))) {
    branches.push(`((${status}) = '待提交模具影像'${admin ? '' : ` AND COALESCE(po.handler_union_id, NULLIF(po.payload->>'handlerId', '')) = ${input.me}`})`)
  }
  return `(${branches.join(' OR ') || 'FALSE'}) AND NOT ${productionVoidSql()}
    AND COALESCE(po.workflow_status, '') <> '已完成'
    AND NOT ((${productionListOrderTypeSql}) = '样品' AND (COALESCE(po.shipped, '') = '已发货' OR COALESCE(po.sample_result, '') = '入库发货'))
    AND NOT ((${productionListOrderTypeSql}) = '大货' AND COALESCE(po.shipped, '') = '已发货' AND COALESCE(current_pq.contract_status, '') IN ('已下发', '已变更'))`
}

export async function registerProductionMediaTaskRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get('/api/production-media-tasks', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const roles = await getProductionWorkspaceRoles(pool, session)
    if (!hasProductionWorkspaceAccess(roles)) return reply.code(403).send({ error: 'production_workspace_forbidden' })
    const query = request.query as { kind?: string; query?: string; page?: string; pageSize?: string; scope?: unknown }
    const scopeError = testRecordScopeError(query.scope, session.unionId)
    if (scopeError) return reply.code(scopeError.statusCode).send({ error: scopeError.error })
    const kind = query.kind || 'all'
    if (!(PRODUCTION_MEDIA_KINDS as readonly string[]).includes(kind)) return reply.code(400).send({ error: 'invalid_production_media_kind' })
    const { page, pageSize } = parseListPage(query)
    const actionKeys = await getPolicyActionKeys(pool, session, 'production')
    const sameOwnerPolicy = await getProductionSameOwnerPolicy(pool, session, roles, actionKeys)
    const values: Array<string | number | string[]> = []
    const conditions = ['po.deleted_at IS NULL', productionWorkspaceVisibleSql('po', config.PRODUCTION_WORKSPACE_TEST_ONLY), testRecordListSql('po', query.scope, session.unionId)]
    applyProductionVisibility(conditions, values, roles, session.unionId)
    values.push(session.unionId)
    const me = `$${values.length}`
    const sameOwnerVisible = sameOwnerPolicy?.role === 'order_follower' ? `(po.salesperson_union_id = ${me} AND COALESCE(NULLIF(po.handler_union_id, ''), NULLIF(po.payload->>'handlerId', '')) = ${me}) OR ` : ''
    const followerSkuSql = roles.has('super_admin') || !roles.has('sales') ? productionFollowerSkuSql
      : `CASE WHEN ${sameOwnerVisible}current_pq.contract_status IN ('已下发', '已变更') THEN ${productionFollowerSkuSql} ELSE '' END`
    const skuSql = `COALESCE(NULLIF(${followerSkuSql}, ''), ${productionBusinessSkuSql})`
    conditions.push(productionMediaTasksSql({ kind: kind as ProductionMediaKind, roles, actionKeys, me, sameOwnerPolicy }))
    // Keep this owner parameter bound even for admin or a role with no permitted actions.
    conditions.push(`$${values.length}::text IS NOT NULL`)
    const searchFields = [productionBusinessSkuSql, followerSkuSql, productionListMabangOrderSql, productionBusinessRequirementsSql, productionFollowerRequirementsSql]
    const searchTerms = parseWorkspaceSearchTerms(query.query)
    for (const term of searchTerms) {
      const escaped = escapeLikePattern(term)
      values.push(`%${escaped}%`)
      const like = `$${values.length}`
      const businessId = businessRecordIdPrefixSql('production', 'po.id', term, (value) => {
        values.push(value)
        return `$${values.length}`
      })
      const clauses = searchFields.map((field) => `${field} ILIKE ${like} ESCAPE '\\'`)
      if (looksLikeUuidTerm(term)) clauses.push(`po.id::text ILIKE ${like} ESCAPE '\\'`)
      if (looksLikeFeishuRecordIdTerm(term)) clauses.push(`COALESCE(po.feishu_record_id, '') ILIKE ${like} ESCAPE '\\'`)
      if (businessId) clauses.push(businessId)
      conditions.push(`(${clauses.join(' OR ')})`)
    }
    const whereSql = conditions.join(' AND ')
    const counts = await pool.query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM ${productionListFromSqlFor(whereSql)} WHERE ${whereSql}`, values)
    const total = Number(counts.rows[0]?.count || 0)
    if (!total) return { records: [], total: 0, page, pageSize }
    const listValues: Array<string | number | string[]> = [...values]
    const addListValue = (value: string | number | string[]) => { listValues.push(value); return `$${listValues.length}` }
    const primary = searchTerms[0]
    let orderBySql = 'po.created_at DESC, po.id DESC'
    if (primary) {
      const exact = addListValue(primary)
      const escaped = escapeLikePattern(primary)
      const prefix = addListValue(`${escaped}%`)
      const contains = addListValue(`%${escaped}%`)
      const exactId = businessRecordIdExactSql('production', 'po.id', primary, addListValue)
      const prefixId = businessRecordIdPrefixSql('production', 'po.id', primary, addListValue)
      const rankSql = `CASE
        WHEN LOWER(${productionBusinessSkuSql}) = ${exact} OR LOWER(${followerSkuSql}) = ${exact} OR LOWER(${productionListMabangOrderSql}) = ${exact}${exactId ? ` OR ${exactId}` : ''} THEN 0
        WHEN ${productionBusinessSkuSql} ILIKE ${prefix} ESCAPE '\\' OR ${followerSkuSql} ILIKE ${prefix} ESCAPE '\\' OR ${productionListMabangOrderSql} ILIKE ${prefix} ESCAPE '\\'${prefixId ? ` OR ${prefixId}` : ''} THEN 1
        WHEN ${productionBusinessSkuSql} ILIKE ${contains} ESCAPE '\\' OR ${followerSkuSql} ILIKE ${contains} ESCAPE '\\' OR ${productionListMabangOrderSql} ILIKE ${contains} ESCAPE '\\' THEN 2
        ELSE 3
      END`
      orderBySql = `(${rankSql}) ASC, ${orderBySql}`
    }
    const result = await pool.query<{ id: string; business_id: string | null; sku: string; business_sku: string; follower_sku: string; mabang_order: string; order_type: string; status: string; needs_product_images: boolean; product_images: unknown; production_requirements: string; follower_requirements: string; created_at: string }>(
      `SELECT po.id, production_business.business_id AS business_id,
        ${skuSql} AS sku, ${productionBusinessSkuSql} AS business_sku, ${followerSkuSql} AS follower_sku,
        ${productionListMabangOrderSql} AS mabang_order, ${productionListOrderTypeSql} AS order_type, (${productionStatusSql()}) AS status,
        (po.payload->>'needsProductImages' IS DISTINCT FROM 'false') AS needs_product_images,
        po.payload->'productImages' AS product_images,
        ${productionBusinessRequirementsSql} AS production_requirements, ${productionFollowerRequirementsSql} AS follower_requirements, po.created_at::text
        FROM ${productionListFromSql}
        ${businessRecordIdJoin('production_business', 'production', 'po.id')}
        WHERE ${conditions.join(' AND ')}
        ORDER BY ${orderBySql} LIMIT $${listValues.length + 1} OFFSET $${listValues.length + 2}`,
      [...listValues, pageSize, (page - 1) * pageSize],
    )
    return { records: result.rows.map((row) => ({ id: row.id, businessId: row.business_id, sku: row.sku || null, businessSku: row.business_sku || null, followerSku: row.follower_sku || null, mabangOrder: row.mabang_order || null, orderType: row.order_type || null, kind: row.status === '待提交模具影像' ? 'mold' : 'product', needsProductImages: row.needs_product_images !== false, image: firstProductionImage(row.id, row.product_images)?.url || null, productionRequirements: row.production_requirements || null, followerRequirements: row.follower_requirements || null, createdAt: row.created_at })), total, page, pageSize }
  })
}
