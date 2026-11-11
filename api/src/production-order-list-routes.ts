import { businessRecordIdJoin } from './business-record-ids.js'
import { productionRowHeight } from '../../shared/production-row-height.js'
import { canSeeProductionConfirmedLaborFee, productionListFieldVisible } from '../../shared/production-list-fields.js'
import { productionListExtraPayloadSql, productionListExtraValues } from './production-order-list-extra-fields.js'
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import type { ProductionCategory } from '../../shared/production-workspace-views.js'
import {
isProductionView,
productionCreateMethodLabel,
productionIsComplete,
productionIsVoid,
  isProductionCategory,
  productionCategorySql,
productionViewSql,
productionWorkspaceVisibleSql
} from '../../shared/production-order-workflow.js'
import { getSessionUser } from './feishu-auth.js'
import { parseListPage, parseSortField, parseWorkspaceSearchTerms } from './labor-list-query.js'
import { columnFilterSqlConditions, loadSelectColumnFilterFields, parseColumnFilters } from './list-column-filters.js'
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
listProductionImages,
productionListSku,
productionListOutcome,
productionListStatus
} from './production-order-fields.js'
import {
productionColumnFilterExpressions,
productionColumnFilterFieldTypes,
productionListFromSql,
  productionLaborReviewSubmittedSql,
  productionListFromSqlFor,
  productionBusinessSkuSql,
  productionFollowerSkuSql,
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
import { productionListActions } from './production-list-actions.js'

export async function registerProductionListRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {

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
    if (roles.has('sales') && !roles.has('super_admin')) return reply.code(403).send({ error: 'production_supplier_roster_forbidden' })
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
    const canSeeSupplier = roles.has('super_admin') || !roles.has('sales')
    const canSeeConfirmedLaborFee = canSeeProductionConfirmedLaborFee(roles)
    const query = request.query as {
      view?: string
      category?: string
      query?: string
      page?: string
      pageSize?: string
      sortField?: string
      sortDirection?: string
      columnFilters?: string
      idsOnly?: string
      idsPageSize?: string
      afterId?: string
    }
    const view = query.view?.trim() || 'all'
    if (!isProductionView(view)) return reply.code(400).send({ error: 'invalid_production_view' })
    const rawCategory = query.category?.trim() || ''
    if (rawCategory && !isProductionCategory(rawCategory)) return reply.code(400).send({ error: 'invalid_production_category' })
    const category: ProductionCategory | '' = rawCategory as ProductionCategory | ''
    const { page, pageSize } = parseListPage(query)
    const columnFilters = parseColumnFilters(query.columnFilters, productionColumnFilterFieldTypes)
    if (!columnFilters) return reply.code(400).send({ error: 'invalid_production_column_filters' })
    const sortField = parseSortField(query.sortField, productionSortExpressions)
    if (sortField === null) return reply.code(400).send({ error: 'invalid_production_sort_field' })
    if (!productionListFieldVisible(sortField ?? '', canSeeSupplier, canSeeConfirmedLaborFee) || columnFilters.some((filter) => !productionListFieldVisible(filter.field, canSeeSupplier, canSeeConfirmedLaborFee))) {
      return reply.code(403).send({ error: 'production_supplier_forbidden' })
    }
    const sortDirection = query.sortDirection === 'asc' ? 'ASC' : 'DESC'
    const testOnly = config.PRODUCTION_WORKSPACE_TEST_ONLY
    const conditions = ['po.deleted_at IS NULL', productionWorkspaceVisibleSql('po', testOnly)]
    const values: Array<string | number | string[]> = []
    const addValue = (value: string | number | string[]) => { values.push(value); return `$${values.length}` }
    applyProductionVisibility(conditions, values, roles, session.unionId)
    const todoOwner = roles.has('super_admin') ? undefined : addValue(session.unionId)
    if (todoOwner) conditions.push(`${todoOwner}::text IS NOT NULL`)
    for (const term of parseWorkspaceSearchTerms(query.query)) {
      conditions.push(productionSearchCondition(term, addValue))
    }
    const baseConditions = [...conditions]
    const baseValues = [...values]
    const categorySummaryConditions = [...baseConditions]
    const categorySummaryValues = [...baseValues]
    categorySummaryConditions.push(...columnFilterSqlConditions(columnFilters, productionColumnFilterExpressions, (value) => {
      categorySummaryValues.push(value)
      return `$${categorySummaryValues.length}`
    }))
    const categorySummaryWhere = categorySummaryConditions.join(' AND ')
    if (category) conditions.push(productionCategorySql(category, 'po'))
    const statusSummaryConditions = [...conditions]
    const statusSummaryValues = [...values]
    conditions.push(...columnFilterSqlConditions(columnFilters, productionColumnFilterExpressions, addValue))
    statusSummaryConditions.push(...columnFilterSqlConditions(columnFilters, productionColumnFilterExpressions, (value) => {
      statusSummaryValues.push(value)
      return `$${statusSummaryValues.length}`
    }))
    const summaryWhere = statusSummaryConditions.join(' AND ')
    const summaryValues = statusSummaryValues
    const filteredWhere = conditions.join(' AND ')
    const canSalesAct = canCreateProductionOrder(roles)
    const canFollowAct = canFollowProductionOrder(roles)
    const selectedViewSql = view === 'todo'
      ? `${productionWorkspaceVisibleSql('po', testOnly)} AND ${productionTodoSql(canSalesAct, canFollowAct, 'po', todoOwner)}`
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
    const orderSql = sortField
      ? `${productionSortExpressions[sortField]} ${sortDirection} NULLS LAST, po.id ${sortDirection}`
      : 'po.created_at DESC, po.id DESC'
    const list = await pool.query<{
      id: string
      business_id?: string | null
      row_height?: number | null
      feishu_record_id: string | null
      mabang_order: string | null
      sku: string | null
      payload_sku: string | null
      quote_sku: string | null
      business_sku: string | null
      follower_sku: string | null
      business_requirements: string | null
      follower_requirements: string | null
      requirements?: string | null
      quote_description?: string | null
      product_images: unknown
      payload_order_type: unknown
      payload_needs_cad_confirmation: string | null
      create_method: string
      order_type: string | null
      cad_result: string | null
      sample_result: string | null
      shipped: string | null
      void_status: string | null
      remake_result: string | null
      workflow_status: string | null
      handler_union_id: string | null
      handler_name: string | null
      salesperson_union_id: string | null
      salesperson_name: string | null
      quoter_union_id: string | null
      quoter_name: string | null
      purchaser_union_id: string | null
      purchaser_name: string | null
      supplier: string | null
      created_at: string
      updated_at: string | null
      contract_status: string | null
      labor_status: string | null
      labor_review_submitted: boolean
      contract_previously_issued: boolean
      related_quote_ambiguous: boolean
      sync_status: string | null
      sku_source: string
      sale_price: string | null
      sale_currency: string | null
      sale_exchange_rate: string | null
      sale_exchange_rate_month: string | null
      sale_price_rmb: string | null
      list_payload: unknown
    }>(
      `SELECT po.id, po.feishu_record_id, production_business.business_id AS business_id, ${productionColumnFilterExpressions.mabangOrder.expression} AS mabang_order,
              ${productionListExtraPayloadSql(canSeeSupplier, canSeeConfirmedLaborFee)} AS list_payload,
              ${productionRowHeightValueSql} AS row_height,
              po.sku, po.payload->>'sku' AS payload_sku,
              q.payload #>> '{fields,SKU}' AS quote_sku,
              ${productionBusinessSkuSql} AS business_sku,
              ${productionFollowerSkuSql} AS follower_sku,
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
              po.create_method, po.order_type, po.cad_result, po.sample_result,
              po.shipped, po.void_status, po.remake_result, po.workflow_status,
              COALESCE(po.handler_union_id, NULLIF(po.payload->>'handlerId', '')) AS handler_union_id,
              follower.name AS handler_name,
              po.salesperson_union_id, sales.name AS salesperson_name, po.created_at::text, po.updated_at::text,
              quoter.feishu_union_id AS quoter_union_id, quoter.name AS quoter_name,
              purchaser.feishu_union_id AS purchaser_union_id, purchaser.name AS purchaser_name,
              ${canSeeSupplier ? productionColumnFilterExpressions.supplier.expression : 'NULL::text'} AS supplier,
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
    const [counts, categoryCounts, allCount] = await Promise.all([
      pool.query<{ view: string; count: string }>(
      `SELECT 'todo' AS view, COUNT(*)::text AS count FROM ${productionListFromSqlFor(summaryWhere)} WHERE ${summaryWhere} AND ${productionWorkspaceVisibleSql('po', testOnly)} AND ${productionTodoSql(canSalesAct, canFollowAct, 'po', todoOwner)}
       UNION ALL
       SELECT 'assign', COUNT(*)::text FROM ${productionListFromSqlFor(summaryWhere)} WHERE ${summaryWhere} AND ${productionViewSql('assign', 'po', testOnly)}
       UNION ALL
       SELECT 'cad_submit', COUNT(*)::text FROM ${productionListFromSqlFor(summaryWhere)} WHERE ${summaryWhere} AND ${productionViewSql('cad_submit', 'po', testOnly)}
       UNION ALL
       SELECT 'cad', COUNT(*)::text FROM ${productionListFromSqlFor(summaryWhere)} WHERE ${summaryWhere} AND ${productionViewSql('cad', 'po', testOnly)}
       UNION ALL
       SELECT 'supplier', COUNT(*)::text FROM ${productionListFromSqlFor(summaryWhere)} WHERE ${summaryWhere} AND ${productionViewSql('supplier', 'po', testOnly)}
       UNION ALL
       SELECT 'sample', COUNT(*)::text FROM ${productionListFromSqlFor(summaryWhere)} WHERE ${summaryWhere} AND ${productionViewSql('sample', 'po', testOnly)}
       UNION ALL
       SELECT 'follow', COUNT(*)::text FROM ${productionListFromSqlFor(summaryWhere)} WHERE ${summaryWhere} AND ${productionViewSql('follow', 'po', testOnly)}
       UNION ALL
       SELECT 'product_media', COUNT(*)::text FROM ${productionListFromSqlFor(summaryWhere)} WHERE ${summaryWhere} AND ${productionViewSql('product_media', 'po', testOnly)}
       UNION ALL
       SELECT 'mold_media', COUNT(*)::text FROM ${productionListFromSqlFor(summaryWhere)} WHERE ${summaryWhere} AND ${productionViewSql('mold_media', 'po', testOnly)}
       UNION ALL
       SELECT 'mold_confirm', COUNT(*)::text FROM ${productionListFromSqlFor(summaryWhere)} WHERE ${summaryWhere} AND ${productionViewSql('mold_confirm', 'po', testOnly)}
       UNION ALL
       SELECT 'remake', COUNT(*)::text FROM ${productionListFromSqlFor(summaryWhere)} WHERE ${summaryWhere} AND ${productionViewSql('remake', 'po', testOnly)}
       UNION ALL
       SELECT 'done', COUNT(*)::text FROM ${productionListFromSqlFor(summaryWhere)} WHERE ${summaryWhere} AND ${productionViewSql('done', 'po', testOnly)}
       UNION ALL
       SELECT 'inbound', COUNT(*)::text FROM ${productionListFromSqlFor(summaryWhere)} WHERE ${summaryWhere} AND ${productionViewSql('inbound', 'po', testOnly)}
       UNION ALL
       SELECT 'returned', COUNT(*)::text FROM ${productionListFromSqlFor(summaryWhere)} WHERE ${summaryWhere} AND ${productionViewSql('returned', 'po', testOnly)}
       UNION ALL
       SELECT 'void', COUNT(*)::text FROM ${productionListFromSqlFor(summaryWhere)} WHERE ${summaryWhere} AND ${productionViewSql('void', 'po', testOnly)}
       `,
      summaryValues,
      ),
      pool.query<{ view: string; count: string }>(
        `SELECT 'category:bulk' AS view, COUNT(*)::text AS count FROM ${productionListFromSqlFor(categorySummaryWhere)} WHERE ${categorySummaryWhere} AND ${productionCategorySql('bulk', 'po')}
         UNION ALL
         SELECT 'category:sample_order', COUNT(*)::text FROM ${productionListFromSqlFor(categorySummaryWhere)} WHERE ${categorySummaryWhere} AND ${productionCategorySql('sample_order', 'po')}
         UNION ALL
         SELECT 'category:manual', COUNT(*)::text FROM ${productionListFromSqlFor(categorySummaryWhere)} WHERE ${categorySummaryWhere} AND ${productionCategorySql('manual', 'po')}
         UNION ALL
         SELECT 'category:system', COUNT(*)::text FROM ${productionListFromSqlFor(categorySummaryWhere)} WHERE ${categorySummaryWhere} AND ${productionCategorySql('system', 'po')}`,
        categorySummaryValues,
      ),
      pool.query<{ all_count: string }>(
        `SELECT COUNT(*)::text AS all_count FROM ${productionListFromSqlFor(categorySummaryWhere)} WHERE ${categorySummaryWhere} AND ${productionViewSql('all', 'po', testOnly)}`,
        categorySummaryValues,
      ),
    ])
    const filteredTotal = await pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count
         FROM ${productionListFromSqlFor(`${filteredWhere} AND ${selectedViewSql}`)}
        WHERE ${filteredWhere} AND ${selectedViewSql}`,
      values,
    )
    const columnFilterFields = await loadSelectColumnFilterFields(pool, {
      fromSql: productionListFromSql,
      fromSqlFor: productionListFromSqlFor,
      expressions: Object.fromEntries(Object.entries(productionColumnFilterExpressions).filter(([field]) => productionListFieldVisible(field, canSeeSupplier, canSeeConfirmedLaborFee))),
      columnFilters,
      baseConditions: category ? [...baseConditions, productionCategorySql(category, 'po')] : baseConditions,
      baseValues,
      extraConditions: [selectedViewSql],
    })
    const byView = Object.fromEntries(counts.rows.map((row) => [row.view, Number(row.count)]))
    const byCategory = Object.fromEntries(categoryCounts.rows.map((row) => [row.view, Number(row.count)]))
    return {
      view,
      category: category || null,
      page,
      pageSize,
      total: Number(filteredTotal.rows[0]?.count ?? 0),
      permissions: {
        canSeeSupplier,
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
        manual: byCategory['category:manual'] ?? 0,
        system: byCategory['category:system'] ?? 0,
      },
      records: list.rows.map((row) => {
        const canSeeFollowerSku = roles.has('super_admin') || !roles.has('sales') || row.contract_status === '已下发' || row.contract_status === '已变更'
        const visibleFollowerSku = canSeeFollowerSku ? row.follower_sku : null
        const orderType = row.order_type
          || (Array.isArray(row.payload_order_type) && row.payload_order_type.includes('大货') ? '大货' : null)
          || (Array.isArray(row.payload_order_type) && row.payload_order_type.includes('样品') ? '样品' : null)
        const state = {
          createMethod: row.create_method,
          orderType,
          voidStatus: row.void_status,
          cadResult: row.cad_result,
          sampleResult: row.sample_result,
          remakeResult: row.remake_result,
          shipped: row.shipped,
          contractExportedAt: row.contract_status === '已下发' || row.contract_status === '已变更' ? row.created_at : null,
          contractPreviouslyIssued: row.contract_previously_issued,
          isLocalProduction: row.feishu_record_id == null,
          relatedQuoteAmbiguous: row.related_quote_ambiguous,
          handlerUnionId: row.handler_union_id,
          orderQuantity: null,
          workflowStatus: row.workflow_status,
          laborStatus: row.labor_status,
          laborReviewSubmitted: row.labor_review_submitted,
          needsCadConfirmation: row.payload_needs_cad_confirmation !== 'false',
        }
        const voided = productionIsVoid(state)
        const complete = productionIsComplete(state)
        const sku = productionListSku({
          sku: row.business_sku || row.sku,
          followerSku: visibleFollowerSku,
          payloadSku: row.payload_sku,
          quoteSku: row.quote_sku,
        })
        const productImages = listProductionImages(row.id, row.product_images, '产品图')
        const statusInput = { createMethod: row.create_method, workflowStatus: row.workflow_status, handlerUnionId: row.handler_union_id, remakeResult: row.remake_result, voided, complete, cadResult: row.cad_result, orderType, sampleResult: row.sample_result, needsCadConfirmation: row.payload_needs_cad_confirmation !== 'false' }
        return {
          ...productionListExtraValues(row.id, row.list_payload, canSeeSupplier, canSeeConfirmedLaborFee),
          id: row.id,
          rowHeight: productionRowHeight(row.row_height),
          actions: productionListActions(state, { roles, actionKeys, unionId: session.unionId, salespersonUnionId: row.salesperson_union_id }),
          businessId: row.business_id ?? null,
      feishuRecordId: row.feishu_record_id,
          mabangOrder: row.mabang_order,
          sku,
          businessSku: row.business_sku || null,
          followerSku: visibleFollowerSku || null,
          skuSource: row.sku_source,
          image: productImages[0]?.url ?? null,
          productImages,
          productionRequirements: row.business_requirements || row.requirements || row.quote_description || '',
          businessRequirements: row.business_requirements || row.requirements || row.quote_description || '',
          followerRequirements: row.follower_requirements || '',
          createMethod: row.create_method,
          createMethodLabel: productionCreateMethodLabel(row.create_method),
          orderType,
          status: productionListStatus(statusInput),
          outcome: productionListOutcome(statusInput),
          laborStatus: row.labor_status,
          cadResult: row.cad_result,
          sampleResult: row.sample_result,
          shipped: row.shipped,
          voided,
          complete,
          handler: row.handler_union_id ? { unionId: row.handler_union_id, name: row.handler_name } : null,
          salesperson: row.salesperson_union_id ? { unionId: row.salesperson_union_id, name: row.salesperson_name } : null,
          quoter: row.quoter_union_id ? { unionId: row.quoter_union_id, name: row.quoter_name } : null,
          purchaser: row.purchaser_union_id ? { unionId: row.purchaser_union_id, name: row.purchaser_name } : null,
          ...(canSeeSupplier ? { supplier: row.supplier || null } : {}),
          createdAt: row.created_at,
          updatedAt: row.updated_at ?? null,
          orderStatus: row.contract_status?.trim() || null,
          relatedQuoteAmbiguous: row.related_quote_ambiguous,
          syncStatus: row.sync_status,
          saleCurrency: row.sale_currency || null,
          salePrice: row.sale_price == null ? null : {
            amount: Number(row.sale_price),
            currency: row.sale_currency || 'CNY',
            rmb: Number(row.sale_price_rmb),
            exchangeRate: Number(row.sale_exchange_rate || (row.sale_currency === 'CNY' ? 1 : 0)),
            exchangeRateMonth: row.sale_exchange_rate_month,
          },
        }
      }),
    }
  })
}
