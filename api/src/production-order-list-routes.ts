import { conditionalCountsSql } from './list-conditional-counts.js'
import { productionDesignSalespersonSql } from './production-order-resubmit.js'
import { businessRecordIdJoin } from './business-record-ids.js'
import { productionPushedAtSql } from './production-pushed-at.js'
import { productionTimelinessEventsSql } from './production-timeliness-query.js'
import { productionListOrderSql } from './production-list-order.js'
import { canSeeProductionConfirmedLaborFee, productionListFieldVisible } from '../../shared/production-list-fields.js'
import { productionListExtraPayloadSql } from './production-order-list-extra-fields.js'
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { normalizeProductionStatusFilterValues, type ProductionCategory } from '../../shared/production-workspace-views.js'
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
  productionListJoinsSql,
  productionViewCountsSql,
  productionLaborReviewSubmittedSql,
  productionSupplierDraftLinkConflictSql,
  productionListFromSqlFor,
  productionBusinessSkuSql,
  productionFollowerSkuPresentSql,
productionSearchCondition,
  productionSearchRankSql,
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
import { testRecordAccessibleSql, testRecordListSql, testRecordScopeError, testRecordScopedListSql } from './test-record-scope.js'
import { loadWorkspaceTestTotal } from './workspace-test-record-count.js'
import { isValidWorkspaceSearchScope, normalizeWorkspaceSearchScope } from '../../shared/workspace-search.js'
import { productionVoidedSql } from '../../shared/production-workspace-views.js'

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
    const [actionKeys, policyCreationRoles] = await Promise.all([
      getPolicyActionKeys(pool, session, 'production'),
      getPolicyRoles(pool, session, ['production'], 'production.order.create', [...roles]),
    ])
    const creationRoles = productionWorkspaceCreationRoles(roles, policyCreationRoles)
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
      searchScope?: string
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
    const parsedFilters = parseColumnFilters(query.columnFilters, productionColumnFilterFieldTypes)
    if (!parsedFilters) return reply.code(400).send({ error: 'invalid_production_column_filters' })
    const columnFilters = parsedFilters.map((filter) => filter.field === 'status'
      ? { ...filter, values: normalizeProductionStatusFilterValues(filter.values) }
      : filter.field === 'createMethod'
        ? { ...filter, values: [...new Set(filter.values.map((value) => value === '人工创建' ? '手动新建' : value === '系统创建' || value === '来自报价单' || value === '由报价生成' ? '关联生成' : value))] }
        : filter)
    const sortRules = parseColumnSortRules(query.sortRules, query.sortField, query.sortDirection, productionSortExpressions)
    if (sortRules === null) return reply.code(400).send({ error: 'invalid_production_sort_field' })
    const columnFilterLogic = parseColumnFilterLogic(query.columnFilterLogic)
    if (!isValidWorkspaceSearchScope('production', query.searchScope)) return reply.code(400).send({ error: 'invalid_search_scope' })
    const searchScope = normalizeWorkspaceSearchScope('production', query.searchScope)
    if (searchScope === 'supplier' && !canSeeSupplier) return reply.code(403).send({ error: 'production_supplier_forbidden' })
    if (sortRules.some((rule) => !productionListFieldVisible(rule.field, canSeeSupplier, canSeeConfirmedLaborFee)) || columnFilters.some((filter) => !productionListFieldVisible(filter.field, canSeeSupplier, canSeeConfirmedLaborFee))) {
      return reply.code(403).send({ error: 'production_supplier_forbidden' })
    }
    const testOnly = config.PRODUCTION_WORKSPACE_TEST_ONLY
    const conditions = ['po.deleted_at IS NULL', productionWorkspaceVisibleSql('po', testOnly), testRecordListSql('po', query.scope, session.unionId)]
    const values: Array<string | number | string[]> = []
    const addValue = (value: string | number | string[]) => { values.push(value); return `$${values.length}` }
    applyProductionVisibility(conditions, values, roles, session.unionId)
    const todoOwner = roles.has('super_admin') ? undefined : addValue(session.unionId)
    if (todoOwner) conditions.push(`${todoOwner}::text IS NOT NULL`)
    const sameOwnerSql = todoOwner ? `(po.salesperson_union_id = ${todoOwner} AND COALESCE(NULLIF(po.handler_union_id, ''), NULLIF(po.payload->>'handlerId', '')) = ${todoOwner})` : 'FALSE'
    const columnExpressions = productionVisibleListExpressions(baseCanSeeSupplier, canUseSameOwnerFields ? sameOwnerSql : 'FALSE')
    const searchOptions = {
      businessSkuSql: columnExpressions.businessSku.expression,
      followerSkuSql: columnExpressions.followerSku.expression,
      supplierSql: canSeeSupplier ? columnExpressions.supplier.expression : null,
      quoterSql: columnExpressions.quoter.expression,
      purchaserSql: columnExpressions.purchaser.expression,
      remarkSql: columnExpressions.remark.expression,
      searchScope,
    }
    const searchTerms = parseWorkspaceSearchTerms(query.query)
    for (const term of searchTerms) {
      conditions.push(productionSearchCondition(term, addValue, searchOptions))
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
      const eligible = sameOwnerPolicy ? `(${own} OR (${sameOwnerSql} AND ${productionSameOwnerTodoSql(sameOwnerPolicy, alias)}))` : own
      return `${eligible} AND NOT ${productionVoidedSql(alias)}`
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
    const listValues: Array<string | number | string[]> = [...values]
    const addListValue = (value: string | number | string[]) => { listValues.push(value); return `$${listValues.length}` }
    const searchRankSql = !sortRules.length && searchTerms.length > 0
      ? productionSearchRankSql(searchTerms, addListValue, searchOptions)
      : null
    const baseOrderSql = productionListOrderSql({ sorts: sortRules, roles, personalView: query.sortScope === 'personal', baseCanSeeSupplier, columns: columnExpressions })
    const orderSql = searchRankSql ? `(${searchRankSql}) ASC, ${baseOrderSql}` : baseOrderSql
    const pagedOrderSql = orderSql.replace(/\bpushed_at\b/g, productionPushedAtSql)
    const listPromise = pool.query<ProductionListRow>(
      `WITH paged_orders AS (
         SELECT po.id, ROW_NUMBER() OVER (ORDER BY ${pagedOrderSql}) AS _ord
           FROM ${productionListFromSqlFor(`${openWhere} ${pagedOrderSql}`)}
          WHERE ${openWhere}
          ORDER BY ${pagedOrderSql}
          LIMIT $${listValues.length + 1} OFFSET $${listValues.length + 2}
       )
       SELECT po.id, po.feishu_record_id, production_business.business_id AS business_id, ${productionColumnFilterExpressions.mabangOrder.expression} AS mabang_order,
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
              po.shipped, po.void_status, po.void_confirmed_at, po.remake_result, po.workflow_status,
              po.close_status, po.close_requested_by_union_id, po.close_requested_at::text, po.close_request_note,
              po.close_reviewed_by_union_id, po.close_reviewed_at::text, po.close_review_note,
              (SELECT close_requester.name FROM users close_requester WHERE close_requester.feishu_union_id = po.close_requested_by_union_id LIMIT 1) AS close_requested_by_name,
              (SELECT close_reviewer.name FROM users close_reviewer WHERE close_reviewer.feishu_union_id = po.close_reviewed_by_union_id LIMIT 1) AS close_reviewed_by_name,
              po.pause_status, po.pause_requested_by_union_id, po.pause_requested_at::text, po.pause_request_note,
              po.pause_confirmed_by_union_id, po.pause_confirmed_at::text, po.pause_confirm_note,
              (SELECT pause_requester.name FROM users pause_requester WHERE pause_requester.feishu_union_id = po.pause_requested_by_union_id LIMIT 1) AS pause_requested_by_name,
              (SELECT pause_confirmer.name FROM users pause_confirmer WHERE pause_confirmer.feishu_union_id = po.pause_confirmed_by_union_id LIMIT 1) AS pause_confirmed_by_name,
              COALESCE(po.handler_union_id, NULLIF(po.payload->>'handlerId', '')) AS handler_union_id,
              follower.name AS handler_name,
              po.salesperson_union_id, sales.name AS salesperson_name, po.created_at::text, po.updated_at::text,
              ${productionPushedAtSql} AS pushed_at,
              ${productionTimelinessEventsSql} AS timeliness_events,
              quoter.feishu_union_id AS quoter_union_id, quoter.name AS quoter_name,
              purchaser.feishu_union_id AS purchaser_union_id, purchaser.name AS purchaser_name,
              ${canSeeSupplier ? columnExpressions.supplier.expression : 'NULL::text'} AS supplier,
              CASE WHEN COALESCE(current_pq.ambiguous, false) THEN '关联工费记录不唯一' ELSE current_pq.contract_status END AS contract_status,
              current_pq.labor_status,
              COALESCE(current_pq.contract_previously_issued, false) AS contract_previously_issued,
              ${productionLaborReviewSubmittedSql} AS labor_review_submitted,
              (current_pq.id IS NOT NULL) AS has_linked_quote,
              ${productionSupplierDraftLinkConflictSql} AS supplier_draft_link_conflict,
              COALESCE(current_pq.ambiguous, false) AS related_quote_ambiguous,
              ${productionSyncStatusSql} AS sync_status
         FROM production_orders po
         JOIN paged_orders _p ON _p.id = po.id
         ${productionListJoinsSql}
        ${businessRecordIdJoin('production_business', 'production', 'po.id')}
        ${productionRowHeightJoinSql}
        ORDER BY _p._ord`,
      [...listValues, pageSize, (page - 1) * pageSize],
    )
    const filteredTotalPromise = pool.query<{ count: string; version: string; recovery: boolean }>(
      `SELECT COUNT(*)::text AS count, pg_current_snapshot()::text AS version, pg_is_in_recovery() AS recovery
         FROM ${productionListFromSqlFor(`${filteredWhere} AND ${selectedViewSql}`)}
        WHERE ${filteredWhere} AND ${selectedViewSql}`,
      values,
    )
    const [list, counts, categoryCounts, allCount, filteredTotal, columnFilterFields, testTotal] = await Promise.all([
      listPromise,
      pool.query<{ view: string; count: string }>(
        productionViewCountsSql({ todoSql: todoSql(), summaryWhere }),
        summaryValues,
      ),
      pool.query<{ view: string; count: string }>(
        conditionalCountsSql({
          'category:bulk': productionCategorySql('bulk', 'po'),
          'category:sample_order': productionCategorySql('sample_order', 'po'),
          'category:bead': productionCategorySql('bead', 'po'),
          'category:manual': productionCategorySql('manual', 'po'),
          'category:system': productionCategorySql('system', 'po'),
        }, `${categorySummaryWhere} AND NOT ${productionVoidedSql()}`, productionListFromSqlFor),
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
      loadWorkspaceTestTotal(pool, {
        alias: 'po', unionId: session.unionId, scope: query.scope,
        conditions: categorySummaryConditions, values: categorySummaryValues, fromSql: productionListFromSqlFor,
      }),
    ])
    const byView = Object.fromEntries(counts.rows.map((row) => [row.view, Number(row.count)]))
    const byCategory = Object.fromEntries(categoryCounts.rows.map((row) => [row.view, Number(row.count)]))
    const records = list.rows.map((row) => mapProductionListRow(row, { roles, actionKeys, unionId: session.unionId, canSeeSupplier: baseCanSeeSupplier, canSeeConfirmedLaborFee, sameOwnerPolicy }))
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
        createManual: canCreateProductionOrder(roles) && creationRoles.length > 0,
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
        pause_pending: byView.pause_pending ?? 0,
        paused: byView.paused ?? 0,
        resume_pending: byView.resume_pending ?? 0,
        void_pending: byView.void_pending ?? 0,
        done: byView.done ?? 0,
        inbound: byView.inbound ?? 0,
        closed: byView.closed ?? 0,
        close_pending: byView.close_pending ?? 0,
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
