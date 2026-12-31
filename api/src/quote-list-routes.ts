import { businessRecordIdJoin } from './business-record-ids.js'
import { WORKSPACE_MAX_PAGE_SIZE } from '../../shared/workspace-pagination.js'
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { getSessionUser } from './feishu-auth.js'
import { getQuoteScope, quoteScopeCondition, quoteCanCopy, quoteCanDelete, quoteCanEditForListReview } from './quote-access.js'
import { quoteRowFromDb } from './quote-store.js'
import { personUnionIdSql } from './quote-store-records.js'
import { joinColumnFilterSqlConditions, loadSelectColumnFilterFields, parseColumnFilterLogic } from './list-column-filters.js'
import { parseIdsOnly, parseIdsPageSize } from './list-select-ids.js'
import { beginQuoteListVisibilityRead, loadQuoteSelectionWithAliases } from './quote-list-visibility.js'
import { quoteAllDefaultOrderSql, quoteListOrdinaryGroupSql, quoteListPinsUrgent, quoteReviewSubmittedAtSql } from './quote-list-order.js'
import {
  buildQuoteStatusWheres,
  parsePositiveInt,
  parseQuoteColumnFilters,
  parseQuoteListViewQuery,
  parseQuoteSearchTerms,
  quoteColumnFilterExpressions,
  quoteFilterExpressions,
  quoteSearchCondition,
  quoteSearchRankSql,
  quoteSortExpressions,
  quoteStatusValues,
  type QuoteListQuery,
} from './quote-list-query.js'
import { isValidWorkspaceSearchScope, normalizeWorkspaceSearchScope } from '../../shared/workspace-search.js'
import { quoteCategorySummarySql, quoteHasProductionOrderSql, quoteOrderStatusSql } from './related-order-status.js'
import { quoteDesignSalespersonSql } from './quote-design-view.js'
import { canViewTestRecords, testRecordListSql, testRecordScopeError, testRecordScopedListSql } from './test-record-scope.js'

export async function registerQuoteListRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get<{ Querystring: QuoteListQuery }>('/api/quotes', async (request, reply) => {
    let visibilityRead: ReturnType<typeof beginQuoteListVisibilityRead> | undefined
    try {
      const session = await getSessionUser(request, config, pool)
      if (!session) return reply.code(401).send({ error: 'unauthenticated' })
      if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
      const scopeError = testRecordScopeError(request.query.scope, session.unionId)
      if (scopeError) return reply.code(scopeError.statusCode).send({ error: scopeError.error })
      const scope = await getQuoteScope(pool, session)
      const query = request.query
    const page = parsePositiveInt(query.page, 1, 100000)
    const pageSize = parsePositiveInt(query.pageSize, 10, WORKSPACE_MAX_PAGE_SIZE)
    const view = parseQuoteListViewQuery(query)
    if (!view) return reply.code(400).send({ error: 'invalid_list_view' })
    const columnFilters = parseQuoteColumnFilters(query.columnFilters)
    if (!columnFilters) return reply.code(400).send({ error: 'invalid_quote_column_filters' })
    const columnFilterLogic = parseColumnFilterLogic(query.columnFilterLogic)
    const conditions = ['q.deleted_at IS NULL']
    const values: Array<string | number | string[]> = []
    const addValue = (value: string | number | string[]) => { values.push(value); return `$${values.length}` }
    const scopeCondition = quoteScopeCondition(scope, (value) => addValue(value), { includeTestAccess: false })
    if (scopeCondition) conditions.push(scopeCondition)
    const status = quoteStatusValues[query.status ?? 'all']
    if (query.status && status === undefined) return reply.code(400).send({ error: 'invalid_status' })
    if (!isValidWorkspaceSearchScope('quotation', query.searchScope)) return reply.code(400).send({ error: 'invalid_search_scope' })
    const searchScope = normalizeWorkspaceSearchScope('quotation', query.searchScope)
    const searchTerms = parseQuoteSearchTerms(query.query)
    for (const term of searchTerms) conditions.push(quoteSearchCondition(term, addValue, searchScope))
    if (query.material) conditions.push(`q.payload #>> '{fields,材质}' ILIKE ${addValue(`%${query.material}%`)}`)
    if (query.salesperson) conditions.push(`COALESCE(q.payload #>> '{fields,业务员,0,name}', q.payload #>> '{fields,业务员}') ILIKE ${addValue(`%${query.salesperson}%`)}`)
    if (query.quoter) conditions.push(`COALESCE(q.payload #>> '{fields,报价员,0,name}', q.payload #>> '{fields,报价员}') ILIKE ${addValue(`%${query.quoter}%`)}`)
    if (query.recognitionStatus) conditions.push(`q.payload #>> '{fields,识别状态}' = ${addValue(query.recognitionStatus)}`)
    const viewConditions = view.filterRules.map((rule) => {
      const field = quoteFilterExpressions[rule.field]
      if (rule.operator === 'isEmpty') return field.kind === 'date' ? `${field.expression} IS NULL` : `${field.expression} = ''`
      if (rule.operator === 'isNotEmpty') return field.kind === 'date' ? `${field.expression} IS NOT NULL` : `${field.expression} <> ''`
      const value = rule.value ?? ''
      if (field.kind === 'date') {
        const comparison = rule.operator === 'equals' ? '=' : rule.operator === 'notEquals' ? '<>' : rule.operator === 'before' ? '<' : rule.operator === 'after' ? '>' : rule.operator === 'onOrBefore' ? '<=' : '>='
        return `${field.expression}::date ${comparison} ${addValue(value)}::date`
      }
      if (rule.operator === 'equals' || rule.operator === 'notEquals') return `${field.expression} ${rule.operator === 'equals' ? '=' : '<>'} ${addValue(value)}`
      return `${field.expression} ${rule.operator === 'contains' ? 'ILIKE' : 'NOT ILIKE'} ${addValue(`%${value}%`)}`
    })
    if (viewConditions.length) conditions.push(`(${viewConditions.join(` ${view.filterLogic} `)})`)
    const testCountConditions = [...conditions, testRecordListSql('q', 'test', session.unionId)]
    const testCountValues = [...values]
    testCountConditions.push(...joinColumnFilterSqlConditions(columnFilters, quoteColumnFilterExpressions, (value) => {
      testCountValues.push(value)
      return `$${testCountValues.length}`
    }, columnFilterLogic))
    conditions.push(testRecordScopedListSql('q', query.scope, session.unionId))
    const candidateBaseConditions = [...conditions]
    const candidateBaseValues = [...values]
    conditions.push(...joinColumnFilterSqlConditions(columnFilters, quoteColumnFilterExpressions, addValue, columnFilterLogic))
    const summaryValues = [...values]
    const { listWhere: where, summaryWhere } = buildQuoteStatusWheres(conditions, status, (value) => addValue(value))
    const facetConditions = [...candidateBaseConditions]
    const facetValues: Array<string | number | string[]> = [...candidateBaseValues]
    if (status === '__design__') {
      facetConditions.push(quoteDesignSalespersonSql())
    }
    if (status && !status.startsWith('__')) {
      facetValues.push(status)
      facetConditions.push(`q.status = $${facetValues.length}`)
    }
    const sortField = query.sortRules === undefined && query.sortField && query.sortField in quoteSortExpressions
      ? query.sortField as keyof typeof quoteSortExpressions
      : null
    if (query.sortRules === undefined && query.sortField && !sortField) return reply.code(400).send({ error: 'invalid_quote_sort_field' })
    visibilityRead = beginQuoteListVisibilityRead(app, scope, query.scope, request, reply)
    if (parseIdsOnly(query.idsOnly)) {
      const idsPageSize = parseIdsPageSize(query.idsPageSize)
      if (idsPageSize === null) return reply.code(400).send({ error: 'invalid_ids_page_size' })
      const { result, aliases } = await loadQuoteSelectionWithAliases(pool, {
        idSql: `COALESCE(NULLIF(BTRIM(q.feishu_record_id), ''), q.id::text)`,
        cursorIdSql: 'q.id',
        fromSql: 'quotes q',
        whereSql: where,
        values,
        afterId: query.afterId,
        pageSize: idsPageSize,
      })
      if (!result.ok) return reply.code(400).send({ error: result.error })
      visibilityRead.finish(aliases)
      return { ids: result.ids, total: result.total, nextAfterId: result.nextAfterId }
    }
    const sortRules = query.sortRules !== undefined
      ? view.sortRules
      : sortField
        ? [{ field: sortField, direction: query.sortDirection === 'asc' ? 'asc' as const : 'desc' as const }]
        : view.sortRules
    const sort = sortRules.map((rule) => `${quoteSortExpressions[rule.field]} ${rule.direction === 'asc' ? 'ASC' : 'DESC'} NULLS LAST`)
    const listValues: Array<string | number | string[]> = [...values]
    const addListValue = (value: string | number | string[]) => { listValues.push(value); return `$${listValues.length}` }
    const searchRankSql = !sortRules.length && searchTerms.length > 0
      ? quoteSearchRankSql(searchTerms, addListValue, searchScope)
      : null
    if (quoteListPinsUrgent({ hasQuoterRole: scope.hasQuoterRole, hasExplicitSort: sort.length > 0, status: query.status })) {
      sort.push(`${quoteListOrdinaryGroupSql()} ASC`)
    }
    if (!sortRules.length) {
      if (!query.status || query.status === 'all') sort.push(...quoteAllDefaultOrderSql(scope.hasQuoterRole))
      if (status === 'quote_review') sort.push(`${quoteReviewSubmittedAtSql()} DESC NULLS LAST`)
      if (status === 'approved') sort.push(`${quoteSortExpressions.approvedAt} DESC NULLS LAST`)
    }
    const recognitionViewerValue = listValues.length + 1
    listValues.push(session.unionId, pageSize, (page - 1) * pageSize)
    const innerOrderBy = [...(searchRankSql ? [`(${searchRankSql}) ASC`] : []), ...sort, 'quote_position.position DESC'].join(', ')
    const outerOrderBy = [...(searchRankSql ? ['q.search_rank ASC'] : []), ...sort, 'q.list_position DESC'].join(', ')
    const list = pool.query(
      `SELECT q.id, q.owner_id, q.feishu_record_id, q.status, q.payload, q.updated_at, q.created_at, q.final_amount,
              q.upload_batch_id, q.upload_seq,
              q.review_submitted_at, quote_business.business_id AS business_id, submitted.submitted_at AS submit_review_at, q.urgent_at,
              approved.approved_at, approved.approved_by_name, approved.approved_by_union_id, approved.approved_by_avatar_url,
              submitted.submitted_by_name, submitted.submitted_by_union_id, submitted.submitted_by_avatar_url,
              returned.returned_at, returned.returned_by_name, returned.returned_by_union_id, returned.returned_by_avatar_url,
              calculation.inputs AS calculation_inputs, calculation.result_amount AS calculation_result,
              salesperson_user.feishu_union_id AS salesperson_union_id,
              salesperson_user.name AS salesperson_user_name,
              salesperson_user.avatar_url AS salesperson_avatar_url,
              quoter_user.feishu_union_id AS quoter_union_id,
              quoter_user.name AS quoter_user_name,
              quoter_user.avatar_url AS quoter_avatar_url,
              recognition_view.viewed_at AS recognition_viewed_at,
              ${scope.hasQuoterRole ? `q.status IN ('returned', 'quote_review') AND EXISTS (
                SELECT 1 FROM quote_quoter_access grant_row
                WHERE grant_row.quote_id = q.id AND grant_row.quoter_union_id = $${recognitionViewerValue} AND grant_row.can_write
              )` : 'false'} AS quoter_write_grant,
              ${quoteOrderStatusSql()} AS order_status,
              ${quoteHasProductionOrderSql()} AS has_production_order
       FROM (
         SELECT q.id, q.owner_id, q.feishu_record_id, q.status, q.payload, q.updated_at, q.created_at, q.final_amount,
                q.upload_batch_id, q.upload_seq,
                q.review_submitted_at, q.urgent_at, quote_position.position AS list_position${searchRankSql ? `, (${searchRankSql}) AS search_rank` : ''}
         FROM quotes q
         JOIN quote_list_positions quote_position ON quote_position.quote_id = q.id
         WHERE ${where}
         ORDER BY ${innerOrderBy}
         LIMIT $${listValues.length - 1} OFFSET $${listValues.length}
       ) q
       ${businessRecordIdJoin('quote_business', 'quotation', 'q.id')}
       LEFT JOIN users salesperson_user ON salesperson_user.feishu_union_id = ${personUnionIdSql('业务员')}
       LEFT JOIN users quoter_user ON quoter_user.feishu_union_id = ${personUnionIdSql('报价员')}
       LEFT JOIN quote_recognition_views recognition_view
         ON recognition_view.quote_id = q.id
        AND recognition_view.viewer_union_id = $${recognitionViewerValue}
       LEFT JOIN LATERAL (
         SELECT a.created_at AS approved_at, actor.name AS approved_by_name, actor.feishu_union_id AS approved_by_union_id, actor.avatar_url AS approved_by_avatar_url
         FROM audit_logs a
         LEFT JOIN users actor ON actor.id = a.actor_id
         WHERE a.entity_type = 'quote' AND a.entity_id = q.id AND a.action = 'quote.approve'
         ORDER BY a.created_at DESC, a.id DESC LIMIT 1
       ) approved ON true
       LEFT JOIN LATERAL (
         SELECT a.created_at AS submitted_at, actor.name AS submitted_by_name, actor.feishu_union_id AS submitted_by_union_id, actor.avatar_url AS submitted_by_avatar_url
         FROM audit_logs a
         LEFT JOIN users actor ON actor.id = a.actor_id
         WHERE a.entity_type = 'quote' AND a.entity_id = q.id AND a.action = 'quote.submit_review'
         ORDER BY a.created_at DESC, a.id DESC LIMIT 1
       ) submitted ON true
       LEFT JOIN LATERAL (
         SELECT a.created_at AS returned_at, actor.name AS returned_by_name, actor.feishu_union_id AS returned_by_union_id, actor.avatar_url AS returned_by_avatar_url
         FROM audit_logs a
         LEFT JOIN users actor ON actor.id = a.actor_id
         WHERE a.entity_type = 'quote' AND a.entity_id = q.id AND a.action = 'quote.return'
         ORDER BY a.created_at DESC, a.id DESC LIMIT 1
       ) returned ON true
       LEFT JOIN LATERAL (
         SELECT c.inputs, c.result_amount
         FROM quote_calculations c
         WHERE c.quote_id = q.id
         ORDER BY c.version DESC, c.created_at DESC, c.id DESC LIMIT 1
       ) calculation ON true
       ORDER BY ${outerOrderBy}`,
      listValues,
    )
    const categoryCount = status?.startsWith('__')
      ? pool.query<{ total: string }>(`SELECT COUNT(*)::text AS total FROM quotes q WHERE ${where}`, values)
      : null
    const categorySummary = pool.query<Record<string, unknown> & { status_counts?: Record<string, string> }>(quoteCategorySummarySql(summaryWhere, true), summaryValues)
    const columnFilterFields = loadSelectColumnFilterFields(pool, {
      fromSql: 'quotes q',
      expressions: quoteColumnFilterExpressions,
      columnFilters,
      baseConditions: facetConditions,
      baseValues: facetValues,
      columnFilterLogic,
    })
    const testCount = canViewTestRecords(session.unionId)
      ? pool.query<{ test_total: string }>(`SELECT COUNT(*)::text AS test_total FROM quotes q WHERE ${testCountConditions.join(' AND ')}`, testCountValues)
      : Promise.resolve(null)
    const [rows, totalResult, categorySummaryResult, filterFields, testCountResult] = await Promise.all([list, categoryCount, categorySummary, columnFilterFields, testCount])
    const summaryByCategory = categorySummaryResult.rows[0] ?? {}
    const summaryByStatus = Object.fromEntries(Object.entries(summaryByCategory.status_counts ?? {}).map(([status, total]) => [status, Number(total)]))
    const all = Number(summaryByCategory.all ?? Object.values(summaryByStatus).reduce((sum, value) => sum + value, 0))
      // Pricing inputs are read-only for sales users, but must remain visible
      // in the list just as they are on the quote detail page.
      const canViewSensitive = true
      const mappedQuotes = await Promise.all(rows.rows.map(async (row) => ({
        ...quoteRowFromDb(row, canViewSensitive),
        canCopy: quoteCanCopy(scope, row),
        canDelete: quoteCanDelete(scope, row),
        canEditForWorkflow: await quoteCanEditForListReview(pool, scope, row, row.quoter_write_grant === true),
      })))
      const total = totalResult ? Number(totalResult.rows[0]?.total ?? 0) : status ? summaryByStatus[status] ?? 0 : all
      visibilityRead.finish(rows.rows.map(row => ({ localId: row.id, recordId: row.feishu_record_id ?? undefined })))
      return {
        quotes: mappedQuotes,
        total,
        ...(testCountResult ? { testTotal: Number(testCountResult.rows[0]?.test_total ?? 0) } : {}),
        page,
        pageSize,
        nextCursor: null,
        summary: {
          all,
          recognizing: Number(summaryByCategory.recognizing ?? 0),
          sent: Number(summaryByCategory.sent ?? 0),
          legacyImport: Number(summaryByCategory.legacy_import ?? 0),
          productionOrdered: Number(summaryByCategory.production_ordered ?? 0),
          design: Number(summaryByCategory.design ?? 0),
          businessConfirmation: summaryByStatus.business_confirmation ?? 0,
          quoteReview: summaryByStatus.quote_review ?? 0,
          approved: summaryByStatus.approved ?? 0,
          returned: summaryByStatus.returned ?? 0,
        },
        columnFilterFields: filterFields,
      }
    } catch (error) {
      request.log.error({ err: error }, 'Quote list request failed')
      return reply.code(503).send({ error: 'quote_list_unavailable', requestId: request.id })
    } finally {
      visibilityRead?.dispose()
    }
  })
}
