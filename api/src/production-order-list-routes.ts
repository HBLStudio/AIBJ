import { conditionalCountsSql } from './list-conditional-counts.js'
import { productionDesignSalespersonSql } from './production-order-resubmit.js'
import { businessRecordIdJoin } from './business-record-ids.js'
import { productionRoleDefaultOrderSql, productionPushedAtSql } from './production-pushed-at.js'
import { canSeeProductionConfirmedLaborFee, productionListFieldVisible, productionListRestrictedFields } from '../../shared/production-list-fields.js'
import { productionListExtraPayloadSql } from './production-order-list-extra-fields.js'
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import type { ProductionCategory } from '../../shared/production-workspace-views.js'
import {
isProductionView,
  isProductionCategory,
  productionCategorySql,
productionViewSql,
productionWorkspaceVisibleSql
} from '../../shared/production-order-workflow.js'
import { getSessionUser } from './feishu-auth.js'
import { parseListPage, parseWorkspaceSearchTerms } from './labor-list-query.js'
import { joinColumnFilterSqlConditions, parseColumnFilterLogic, parseColumnFilters, parseColumnSortRules } from './list-column-filters.js'
import { createProductionCandidateLoader, productionCandidateVersionFromRow } from './production-list-candidates.js'
import { loadListSelectionIds, parseIdsOnly, parseIdsPageSize } from './list-select-ids.js'
import { getPolicyActionKeys, getPolicyRoles } from './permission-policies.js'
import { productionWorkspaceCreationRoles } from '../../shared/production-creation-role.js'
import {
applyProductionVisibility,
  canCreateProductionOrder,
  canFollowProductionOrder,
getProductionWorkspaceRoles,
hasProductionWorkspaceAccess,
} from './production-order-access.js'
import {
productionColumnFilterExpressions,
productionColumnFilterFieldTypes,
productionListFromSql,
  productionLaborReviewSubmittedSql,
  productionListFromSqlFor,
  productionBusinessSkuSql,
  productionFollowerSkuPresentSql,
productionSearchCondition,
productionListSkuSourceSql,
productionBusinessRequirementsSql,
productionFollowerRequirementsSql,
  productionSalePriceSql,
  productionSaleCurrencySql,
  productionSaleExchangeRateSql,
  productionSaleExchangeRateMonthSql,
  productionSalePriceRmbSql,
productionSyncStatusSql,
  productionTodoSql,
productionSortExpressions,
  productionRowHeightJoinSql,
  productionRowHeightValueSql,
} from './production-order-list-query.js'
import { listSupplierRoster } from './purchaser-users.js'
import { mapProductionListRow, type ProductionListRow } from './production-order-list-map.js'
import { getProductionSameOwnerPolicy, productionRecordAccess } from './production-same-owner-access.js'
import { productionVisibleListExpressions, productionSameOwnerTodoSql } from './production-same-owner-list-policy.js'
import { testRecordAccessibleSql, testRecordListSql, testRecordScopeError } from './test-record-scope.js'
import { loadWorkspaceTestTotal } from './workspace-test-record-count.js'

export async function registerProductionListRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  const loadCandidates = createProductionCandidateLoader()

  app.get('/api/production-workspace/quoters', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const roles = await getProductionWorkspaceRoles(pool, session)
    if (!hasProductionWorkspaceAccess(roles)) return reply.code(403).send({ error: 'production_workspace_forbidden' })
    const users = await pool.query<{ union_id: string; name: string; avatar_url: string | null }>(
      `SELECT DISTINCT u.feishu_union_id AS union_id, u.name, u.avatar_url
         FROM users u
        WHERE u.is_active = true AND u.feishu_union_id IS NOT NULL AND u.feishu_union_id NOT LIKE 'ou_%'
          AND (
            EXISTS (SELECT 1 FROM role_assignments ra JOIN roles r ON r.id = ra.role_id
                     WHERE ra.user_id = u.id AND ra.is_active = true AND r.code = 'quoter')
            OR (u.feishu_union_id = $1 AND EXISTS (SELECT 1 FROM role_assignments ra JOIN roles r ON r.id = ra.role_id
                     WHERE ra.user_id = u.id AND ra.is_active = true AND r.code = 'super_admin'))
          )
        ORDER BY u.name`,
      [session.unionId],
    )
    return { users: users.rows.map((user) => ({ unionId: user.union_id, name: user.name, avatarUrl: user.avatar_url })) }
  })


  app.get('/api/production-workspace/suppliers', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const roles = await getProductionWorkspaceRoles(pool, session)
    if (!hasProductionWorkspaceAccess(roles)) return reply.code(403).send({ error: 'production_workspace_forbidden' })
    if (roles.has('sales') && !roles.has('super_admin') && !roles.has('workspace_reader') && !roles.has('workspace_editor')) {
      const actionKeys = await getPolicyActionKeys(pool, session, 'production')
      const policy = await getProductionSameOwnerPolicy(pool, session, roles, actionKeys)
      const own = await pool.query<{ salesperson_union_id: string; handler_union_id: string }>(`SELECT po.salesperson_union_id,
        COALESCE(NULLIF(po.handler_union_id, ''), NULLIF(po.payload->>'handlerId', '')) AS handler_union_id
        FROM production_orders po WHERE po.deleted_at IS NULL
        AND ${productionWorkspaceVisibleSql('po', config.PRODUCTION_WORKSPACE_TEST_ONLY)}
        AND ${testRecordAccessibleSql('po', session.unionId)}
        AND po.salesperson_union_id = $1 AND COALESCE(NULLIF(po.handler_union_id, ''), NULLIF(po.payload->>'handlerId', '')) = $1 LIMIT 1`, [session.unionId])
      const row = own.rows[0]
      const access = row && productionRecordAccess(roles, actionKeys, session.unionId, row.salesperson_union_id, row.handler_union_id, policy)
      if (!access?.sameOwnerAccess?.editFollowerFields) return reply.code(403).send({ error: 'production_supplier_roster_forbidden' })
    }
    return { suppliers: await listSupplierRoster(pool) }
  })


  app.get('/api/production-workspace', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const roles = await getProductionWorkspaceRoles(pool, session)
    if (!hasProductionWorkspaceAccess(roles)) return reply.code(403).send({ error: 'production_workspace_forbidden' })
    const actionKeys = await getPolicyActionKeys(pool, session, 'production')
    const creationRoles = session.grayEnabled === true ? productionWorkspaceCreationRoles(roles, await getPolicyRoles(pool, session, ['production'], 'production.order.create', [...roles])) : []
    const sameOwnerPolicy = await getProductionSameOwnerPolicy(pool, session, roles, actionKeys)
    const baseCanSeeSupplier = roles.has('super_admin') || roles.has('workspace_reader') || roles.has('workspace_editor') || !roles.has('sales')
    const canUseSameOwnerFields = Boolean(sameOwnerPolicy) || canCreateProductionOrder(roles) && canFollowProductionOrder(roles)
      && actionKeys.has('production.order.edit_sales') && actionKeys.has('production.order.edit_follower')
    const canSeeSupplier = baseCanSeeSupplier || canUseSameOwnerFields
    const canSeeConfirmedLaborFee = canSeeProductionConfirmedLaborFee(roles)
    const query = request.query as {
      scope?: string
      view?: string
      category?: string
      query?: string
      page?: string
      pageSize?: string
      sortField?: string
      sortDirection?: string
      sortRules?: string
      columnFilters?: string
      columnFilterLogic?: string
      idsOnly?: string
      idsPageSize?: string
      afterId?: string
      sortScope?: string
    }
    const scopeError = testRecordScopeError(query.scope, session.unionId)
    if (scopeError) return reply.code(scopeError.statusCode).send({ error: scopeError.error })
    const view = query.view?.trim() || 'all'
    if (!isProductionView(view)) return reply.code(400).send({ error: 'invalid_production_view' })
    const rawCategory = query.category?.trim() || ''
    if (rawCategory && !isProductionCategory(rawCategory)) return reply.code(400).send({ error: 'invalid_production_category' })
    const category: ProductionCategory | '' = rawCategory as ProductionCategory | ''
    const { page, pageSize } = parseListPage(query)
    const columnFilters = parseColumnFilters(query.columnFilters, productionColumnFilterFieldTypes)
    if (!columnFilters) return reply.code(400).send({ error: 'invalid_production_column_filters' })
    const sortRules = parseColumnSortRules(query.sortRules, query.sortField, query.sortDirection, productionSortExpressions)
    if (sortRules === null) return reply.code(400).send({ error: 'invalid_production_sort_field' })
    const columnFilterLogic = parseColumnFilterLogic(query.columnFilterLogic)
    if (sortRules.some((rule) => !productionListFieldVisible(rule.field, canSeeSupplier, canSeeConfirmedLaborFee)) || columnFilters.some((filter) => !productionListFieldVisible(filter.field, canSeeSupplier, canSeeConfirmedLaborFee))) {
      return reply.code(403).send({ error: 'production_supplier_forbidden' })
    }
    const testOnly = config.PRODUCTION_WORKSPACE_TEST_ONLY
    const conditions = ['po.deleted_at IS NULL', productionWorkspaceVisibleSql('po', testOnly), testRecordListSql('po', query.scope)]
    const values: Array<string | number | string[]> = []
    const addValue = (value: string | number | string[]) => { values.push(value); return `$${values.length}` }
    applyProductionVisibility(conditions, values, roles, session.unionId)
    const todoOwner = roles.has('super_admin') ? undefined : addValue(session.unionId)
    if (todoOwner) conditions.push(`${todoOwner}::text IS NOT NULL`)
    const sameOwnerSql = todoOwner ? `(po.salesperson_union_id = ${todoOwner} AND COALESCE(NULLIF(po.handler_union_id, ''), NULLIF(po.payload->>'handlerId', '')) = ${todoOwner})` : 'FALSE'
    const columnExpressions = productionVisibleListExpressions(baseCanSeeSupplier, canUseSameOwnerFields ? sameOwnerSql : 'FALSE')
    for (const term of parseWorkspaceSearchTerms(query.query)) {
      conditions.push(productionSearchCondition(term, addValue, columnExpressions.sku.expression))
    }
    const baseConditions = [...conditions]
    const baseValues = [...values]
    const categorySummaryConditions = [...baseConditions]
    const categorySummaryValues = [...baseValues]
    categorySummaryConditions.push(...joinColumnFilterSqlConditions(columnFilters, columnExpressions, (value) => {
      categorySummaryValues.push(value)
      return `$${categorySummaryValues.length}`
    }, columnFilterLogic))
    const categorySummaryWhere = categorySummaryConditions.join(' AND ')
    if (category) conditions.push(productionCategorySql(category, 'po'))
    const statusSummaryConditions = [...conditions]
    const statusSummaryValues = [...values]
    conditions.push(...joinColumnFilterSqlConditions(columnFilters, columnExpressions, addValue, columnFilterLogic))
    statusSummaryConditions.push(...joinColumnFilterSqlConditions(columnFilters, columnExpressions, (value) => {
      statusSummaryValues.push(value)
      return `$${statusSummaryValues.length}`
    }, columnFilterLogic))
    const summaryWhere = statusSummaryConditions.join(' AND ')
    const summaryValues = statusSummaryValues
    const filteredWhere = conditions.join(' AND ')
    const canSalesAct = canCreateProductionOrder(roles)
    const canFollowAct = canFollowProductionOrder(roles)
    const todoSql = (alias = 'po') => {
      const own = productionTodoSql(canSalesAct, canFollowAct, alias, todoOwner)
      return sameOwnerPolicy ? `(${own} OR (${sameOwnerSql} AND ${productionSameOwnerTodoSql(sameOwnerPolicy, alias)}))` : own
    }
    const selectedViewSql = view === 'todo'
      ? `${productionWorkspaceVisibleSql('po', testOnly)} AND ${todoSql()}`
      : productionViewSql(view, 'po', testOnly)
    const openWhere = `${conditions.join(' AND ')} AND ${selectedViewSql}`
    if (parseIdsOnly(query.idsOnly)) {
        const idsPageSize = parseIdsPageSize(query.idsPageSize)
        if (idsPageSize === null) return reply.code(400).send({ error: 'invalid_ids_page_size' })
      const result = await loadListSelectionIds(pool, {
        idSql: 'po.id::text',
          cursorIdSql: 'po.id',
        fromSql: productionListFromSqlFor(openWhere),
        whereSql: openWhere,
        values,
          afterId: query.afterId,
          pageSize: idsPageSize,
      })
      if (!result.ok) return reply.code(400).send({ error: result.error })
        return { ids: result.ids, total: result.total, nextAfterId: result.nextAfterId }
    }
    const orderSql = sortRules.length
      ? `${sortRules.map((rule) => `${!baseCanSeeSupplier && (productionListRestrictedFields.has(rule.field) || ['sku', 'followerSku'].includes(rule.field)) ? columnExpressions[rule.field].expression : productionSortExpressions[rule.field]} ${rule.direction === 'asc' ? 'ASC' : 'DESC'} NULLS LAST`).join(', ')}, po.id ${sortRules[sortRules.length - 1]?.direction === 'asc' ? 'ASC' : 'DESC'}`
      : productionRoleDefaultOrderSql(roles, query.sortScope === 'personal')
    const listPromise = pool.query<ProductionListRow>(
      `SELECT po.id, po.feishu_record_id, production_business.business_id AS business_id, ${productionColumnFilterExpressions.mabangOrder.expression} AS mabang_order,
              ${productionListExtraPayloadSql(canSeeSupplier, canSeeConfirmedLaborFee)} AS list_payload,
              ${productionRowHeightValueSql} AS row_height,
              po.sku, po.payload->>'sku' AS payload_sku,
              q.payload #>> '{fields,SKU}' AS quote_sku,
              ${productionBusinessSkuSql} AS business_sku,
              ${columnExpressions.followerSku.expression} AS follower_sku,
              ${productionFollowerSkuPresentSql} AS follower_sku_present,
              ${productionListSkuSourceSql} AS sku_source,
              ${productionBusinessRequirementsSql} AS business_requirements,
              ${productionFollowerRequirementsSql} AS follower_requirements,
              CASE WHEN jsonb_typeof(po.payload->'productImages') = 'array' AND jsonb_array_length(po.payload->'productImages') > 0
                   THEN po.payload->'productImages'
                   ELSE COALESCE(po.payload #> '{fields,产品图片}', '[]'::jsonb) END AS product_images,
              po.payload->'orderType' AS payload_order_type,
              CASE WHEN po.payload->>'workflowEntry' = 'labor' THEN 'false' ELSE po.payload->>'needsCadConfirmation' END AS payload_needs_cad_confirmation,
              ${productionSalePriceSql} AS sale_price,
              ${productionSaleCurrencySql} AS sale_currency,
              ${productionSaleExchangeRateSql} AS sale_exchange_rate,
              ${productionSaleExchangeRateMonthSql} AS sale_exchange_rate_month,
              ${productionSalePriceRmbSql} AS sale_price_rmb,
              ${productionDesignSalespersonSql()} AS design_salesperson,
              po.create_method, po.order_type, po.cad_result, po.sample_result,
              po.shipped, po.void_status, po.remake_result, po.workflow_status,
              COALESCE(po.handler_union_id, NULLIF(po.payload->>'handlerId', '')) AS handler_union_id,
              follower.name AS handler_name,
              po.salesperson_union_id, sales.name AS salesperson_name, po.created_at::text, po.updated_at::text,
              ${productionPushedAtSql} AS pushed_at,
              quoter.feishu_union_id AS quoter_union_id, quoter.name AS quoter_name,
              purchaser.feishu_union_id AS purchaser_union_id, purchaser.name AS purchaser_name,
              ${canSeeSupplier ? columnExpressions.supplier.expression : 'NULL::text'} AS supplier,
              CASE WHEN COALESCE(current_pq.ambiguous, false) THEN '关联工费记录不唯一' ELSE current_pq.contract_status END AS contract_status,
              current_pq.labor_status,
              COALESCE(current_pq.contract_previously_issued, false) AS contract_previously_issued,
              ${productionLaborReviewSubmittedSql} AS labor_review_submitted,
              COALESCE(current_pq.ambiguous, false) AS related_quote_ambiguous,
              ${productionSyncStatusSql} AS sync_status
         FROM ${productionListFromSql}
        ${businessRecordIdJoin('production_business', 'production', 'po.id')}
        ${productionRowHeightJoinSql}
        WHERE ${openWhere}
        ORDER BY ${orderSql}
        LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, pageSize, (page - 1) * pageSize],
    )
    const filteredTotalPromise = pool.query<{ count: string; version: string; recovery: boolean }>(
      `SELECT COUNT(*)::text AS count, pg_current_snapshot()::text AS version, pg_is_in_recovery() AS recovery
         FROM ${productionListFromSqlFor(`${filteredWhere} AND ${selectedViewSql}`)}
        WHERE ${filteredWhere} AND ${selectedViewSql}`,
      values,
    )
    const [list, counts, categoryCounts, allCount, filteredTotal, columnFilterFields] = await Promise.all([
      listPromise,
      pool.query<{ view: string; count: string }>(
      conditionalCountsSql({
        todo: `${productionWorkspaceVisibleSql('po', testOnly)} AND ${todoSql()}`,
        assign: productionViewSql('assign', 'po', testOnly),
        cad_submit: productionViewSql('cad_submit', 'po', testOnly),
        cad: productionViewSql('cad', 'po', testOnly),
        supplier: productionViewSql('supplier', 'po', testOnly),
        sample: productionViewSql('sample', 'po', testOnly),
        follow: productionViewSql('follow', 'po', testOnly),
        product_media: productionViewSql('product_media', 'po', testOnly),
        mold_media: productionViewSql('mold_media', 'po', testOnly),
        mold_confirm: productionViewSql('mold_confirm', 'po', testOnly),
        remake: productionViewSql('remake', 'po', testOnly),
        done: productionViewSql('done', 'po', testOnly),
        inbound: productionViewSql('inbound', 'po', testOnly),
        returned: productionViewSql('returned', 'po', testOnly),
        void: productionViewSql('void', 'po', testOnly),
      }, summaryWhere, productionListFromSqlFor),
      summaryValues,
      ),
      pool.query<{ view: string; count: string }>(
        conditionalCountsSql({
          'category:bulk': productionCategorySql('bulk', 'po'),
          'category:sample_order': productionCategorySql('sample_order', 'po'),
          'category:bead': productionCategorySql('bead', 'po'),
          'category:manual': productionCategorySql('manual', 'po'),
          'category:system': productionCategorySql('system', 'po'),
        }, categorySummaryWhere, productionListFromSqlFor),
        categorySummaryValues,
      ),
      pool.query<{ all_count: string }>(
        `SELECT COUNT(*)::text AS all_count FROM ${productionListFromSqlFor(categorySummaryWhere)} WHERE ${categorySummaryWhere} AND ${productionViewSql('all', 'po', testOnly)}`,
        categorySummaryValues,
      ),
      filteredTotalPromise,
      loadCandidates(pool, {
        session, roles: [...roles].sort(), actionKeys: [...actionKeys].sort(),
        sameOwnerPolicy: sameOwnerPolicy ? { role: sameOwnerPolicy.role, actionKeys: [...sameOwnerPolicy.actionKeys].sort() } : null,
        canSeeSupplier, canSeeConfirmedLaborFee, baseCanSeeSupplier, canUseSameOwnerFields,
        scope: query.scope ?? '', testOnly, view, category, search: query.query ?? '', columnFilters,
      }, {
      fromSql: productionListFromSql,
      fromSqlFor: productionListFromSqlFor,
      expressions: Object.fromEntries(Object.entries(columnExpressions).filter(([field]) => productionListFieldVisible(field, canSeeSupplier, canSeeConfirmedLaborFee))),
      columnFilters,
      baseConditions: category ? [...baseConditions, productionCategorySql(category, 'po')] : baseConditions,
      baseValues,
      extraConditions: [selectedViewSql],
        columnFilterLogic,
      }, filteredTotalPromise.then(result => productionCandidateVersionFromRow(result.rows[0]))),
    ])
    const byView = Object.fromEntries(counts.rows.map((row) => [row.view, Number(row.count)]))
    const byCategory = Object.fromEntries(categoryCounts.rows.map((row) => [row.view, Number(row.count)]))
    const records = list.rows.map((row) => mapProductionListRow(row, { roles, actionKeys, unionId: session.unionId, canSeeSupplier: baseCanSeeSupplier, canSeeConfirmedLaborFee, sameOwnerPolicy }))
    const testTotal = await loadWorkspaceTestTotal(pool, {
      alias: 'po', unionId: session.unionId, scope: query.scope,
      conditions: categorySummaryConditions, values: categorySummaryValues, fromSql: productionListFromSqlFor,
    })
    return {
      ...(testTotal === undefined ? {} : { testTotal }),
      view,
      category: category || null,
      page,
      pageSize,
      total: Number(filteredTotal.rows[0]?.count ?? 0),
      permissions: {
        canSeeSupplier,
        canUseSameOwnerFields: records.some(record => Boolean(record.sameOwnerAccess)),
        canSeeConfirmedLaborFee,
        createManual: session.grayEnabled === true && canCreateProductionOrder(roles) && creationRoles.length > 0,
        creationRoles,
        editSalesFields: actionKeys.has('production.order.edit_sales'),
        editFollowerFields: actionKeys.has('production.order.edit_follower'),
        actions: [...actionKeys].filter((key) => key.startsWith('production.') && !key.startsWith('production.order.')).map((key) => key.slice('production.'.length)),
      },
      columnFilterFields,
      summary: {
        all: Number(allCount.rows[0]?.all_count ?? 0),
        todo: byView.todo ?? 0,
        assign: byView.assign ?? 0,
        cad_submit: byView.cad_submit ?? 0,
        cad: byView.cad ?? 0,
        supplier: byView.supplier ?? 0,
        sample: byView.sample ?? 0,
        follow: byView.follow ?? 0,
        product_media: byView.product_media ?? 0,
        mold_media: byView.mold_media ?? 0,
        mold_confirm: byView.mold_confirm ?? 0,
        remake: byView.remake ?? 0,
        done: byView.done ?? 0,
        inbound: byView.inbound ?? 0,
        returned: byView.returned ?? 0,
        void: byView.void ?? 0,
      },
      categories: {
        bulk: byCategory['category:bulk'] ?? 0,
        sample_order: byCategory['category:sample_order'] ?? 0,
        bead: byCategory['category:bead'] ?? 0,
        manual: byCategory['category:manual'] ?? 0,
        system: byCategory['category:system'] ?? 0,
      },
      records,
    }
  })
}
