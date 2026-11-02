import { businessRecordIdJoin } from './business-record-ids.js'
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { getSessionUser } from './feishu-auth.js'
import { getQuoteScope, quoteScopeCondition, quoteCanCopy, quoteCanDelete } from './quote-access.js'
import { quoteRowFromDb } from './quote-store.js'
import { personUnionIdSql } from './quote-store-records.js'
import { columnFilterSqlConditions, loadSelectColumnFilterFields } from './list-column-filters.js'
import { loadListSelectionIds, parseIdsOnly, parseIdsPageSize } from './list-select-ids.js'
import { timestamptzCursorSql } from './list-keyset.js'
import { nextQuoteListCursor, parseQuoteListCursor, quoteListDefaultOrderSql, quoteListPinsUrgent, quoteListQuoterDefaultOrderSql, quoteListSalesUrgentDefaultOrderSql, quoteListUsesQuoterDefaultOrder, withQuoteListKeyset } from './quote-list-order.js'
import {
  buildQuoteStatusWheres,
  parsePositiveInt,
  parseQuoteColumnFilters,
  parseQuoteListViewQuery,
  parseQuoteSearchTerms,
  quoteColumnFilterExpressions,
  quoteFilterExpressions,
  quoteSearchCondition,
  quoteSortExpressions,
  quoteStatusValues,
  type QuoteColumnFilter,
  type QuoteListQuery,
} from './quote-list-query.js'
import { quoteCategorySummarySql, quoteOrderStatusSql } from './related-order-status.js'

function quoteColumnFilterConditions(filters: QuoteColumnFilter[], addValue: (value: string | string[]) => string) {
  return columnFilterSqlConditions(filters, quoteColumnFilterExpressions, addValue)
}

export async function registerQuoteListRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get<{ Querystring: QuoteListQuery }>('/api/quotes', async (request, reply) => {
    try {
      const session = await getSessionUser(request, config, pool)
      if (!session) return reply.code(401).send({ error: 'unauthenticated' })
      if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
      const scope = await getQuoteScope(pool, session)
      const query = request.query
    const page = parsePositiveInt(query.page, 1, 100000)
    const pageSize = parsePositiveInt(query.pageSize, 10, 100)
    const view = parseQuoteListViewQuery(query)
    if (!view) return reply.code(400).send({ error: 'invalid_list_view' })
    const columnFilters = parseQuoteColumnFilters(query.columnFilters)
    if (!columnFilters) return reply.code(400).send({ error: 'invalid_quote_column_filters' })
    const conditions = ['q.deleted_at IS NULL']
    const values: Array<string | number | string[]> = []
    const addValue = (value: string | number | string[]) => { values.push(value); return `$${values.length}` }
    const scopeCondition = quoteScopeCondition(scope, (value) => addValue(value))
    if (scopeCondition) conditions.push(scopeCondition)
    const status = quoteStatusValues[query.status ?? 'all']
    if (query.status && status === undefined) return reply.code(400).send({ error: 'invalid_status' })
    for (const term of parseQuoteSearchTerms(query.query)) conditions.push(quoteSearchCondition(term, addValue))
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
    const candidateBaseConditions = [...conditions]
    const candidateBaseValues = [...values]
    conditions.push(...quoteColumnFilterConditions(columnFilters, addValue))
    const summaryValues = [...values]
    const { listWhere: where, summaryWhere } = buildQuoteStatusWheres(conditions, status, (value) => addValue(value))
    const facetConditions = [...candidateBaseConditions]
    const facetValues: Array<string | number | string[]> = [...candidateBaseValues]
    if (status && !status.startsWith('__')) {
      facetValues.push(status)
      facetConditions.push(`q.status = $${facetValues.length}`)
    }
    const sortField = query.sortField && query.sortField in quoteSortExpressions ? query.sortField as keyof typeof quoteSortExpressions : null
    if (query.sortField && !sortField) return reply.code(400).send({ error: 'invalid_quote_sort_field' })
    if (parseIdsOnly(query.idsOnly)) {
      const idsPageSize = parseIdsPageSize(query.idsPageSize)
      if (idsPageSize === null) return reply.code(400).send({ error: 'invalid_ids_page_size' })
      const result = await loadListSelectionIds(pool, {
        idSql: `COALESCE(NULLIF(BTRIM(q.feishu_record_id), ''), q.id::text)`,
        cursorIdSql: 'q.id',
        fromSql: 'quotes q',
        whereSql: where,
        values,
        afterId: query.afterId,
        pageSize: idsPageSize,
      })
      if (!result.ok) return reply.code(400).send({ error: result.error })
      return { ids: result.ids, total: result.total, nextAfterId: result.nextAfterId }
    }
    const cursor = parseQuoteListCursor(query)
    const hasExplicitSort = Boolean(sortField || view.sortRules.length)
    const useQuoterDefaultOrder = quoteListUsesQuoterDefaultOrder(scope, hasExplicitSort)
    const pinUrgent = quoteListPinsUrgent({ hasQuoterRole: scope.hasQuoterRole, hasExplicitSort, status: query.status })
    const useKeyset = Boolean(cursor) && !hasExplicitSort && !useQuoterDefaultOrder && !pinUrgent
    const { listWhere, listValues } = withQuoteListKeyset({
      whereSql: where,
      values,
      cursor: useKeyset ? cursor : null,
    })
    const offset = useKeyset ? 0 : (page - 1) * pageSize
    const recognitionViewerValue = listValues.length + 1
    listValues.push(session.unionId, pageSize, offset)
    const orderBy = sortField
      ? `${quoteSortExpressions[sortField]} ${query.sortDirection === 'asc' ? 'ASC' : 'DESC'} NULLS LAST`
      : view.sortRules.length
      ? view.sortRules.map((rule) => `${quoteSortExpressions[rule.field]} ${rule.direction === 'asc' ? 'ASC' : 'DESC'} NULLS LAST`).join(', ')
      : useQuoterDefaultOrder
      ? quoteListQuoterDefaultOrderSql
      : pinUrgent
      ? quoteListSalesUrgentDefaultOrderSql
      : quoteListDefaultOrderSql
    const list = pool.query(
      `SELECT q.id, q.owner_id, q.feishu_record_id, q.status, q.payload, q.updated_at, q.created_at, q.upload_batch_id, q.upload_seq, q.final_amount,
              q.created_at_cursor, q.review_submitted_at, quote_business.business_id AS business_id, submitted.submitted_at AS submit_review_at, q.urgent_at,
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
              ${quoteOrderStatusSql()} AS order_status
       FROM (
         SELECT q.id, q.owner_id, q.feishu_record_id, q.status, q.payload, q.updated_at, q.created_at, q.upload_batch_id, q.upload_seq, q.final_amount,
                q.review_submitted_at, q.urgent_at,
                ${timestamptzCursorSql('q.created_at')} AS created_at_cursor
         FROM quotes q
         WHERE ${listWhere}
         ORDER BY ${orderBy}, q.id DESC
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
       ORDER BY ${orderBy}, q.id DESC`,
      listValues,
    )
    const count = pool.query<{ total: string }>(`SELECT COUNT(*)::text AS total FROM quotes q WHERE ${where}`, values)
    const summary = pool.query<{ status: string; total: string }>(`SELECT q.status, COUNT(*)::text AS total FROM quotes q WHERE ${summaryWhere} GROUP BY q.status`, summaryValues)
    const categorySummary = pool.query<Record<string, string>>(quoteCategorySummarySql(summaryWhere), summaryValues)
    const columnFilterFields = loadSelectColumnFilterFields(pool, {
      fromSql: 'quotes q',
      expressions: quoteColumnFilterExpressions,
      columnFilters,
      baseConditions: facetConditions,
      baseValues: facetValues,
    })
    const [rows, totalResult, summaryResult, categorySummaryResult, filterFields] = await Promise.all([list, count, summary, categorySummary, columnFilterFields])
    const summaryByStatus = Object.fromEntries(summaryResult.rows.map((row) => [row.status, Number(row.total)]))
    const summaryByCategory = categorySummaryResult.rows[0] ?? {}
      // Pricing inputs are read-only for sales users, but must remain visible
      // in the list just as they are on the quote detail page.
      const canViewSensitive = true
      const mappedQuotes = rows.rows.map((row) => ({
        ...quoteRowFromDb(row, canViewSensitive),
        canCopy: quoteCanCopy(scope, row),
        canDelete: quoteCanDelete(scope, row),
      }))
      const total = Number(totalResult.rows[0]?.total ?? 0)
      const lastRow = rows.rows[rows.rows.length - 1]
      return {
        quotes: mappedQuotes,
        total,
        page,
        pageSize,
        nextCursor: !hasExplicitSort && !useQuoterDefaultOrder && !pinUrgent
          ? nextQuoteListCursor({
            lastCreatedAt: lastRow?.created_at_cursor ?? lastRow?.created_at,
            lastBatchId: lastRow?.upload_batch_id,
            lastSeq: lastRow?.upload_seq,
            lastId: lastRow?.id,
            page,
            pageSize,
            total,
            rowCount: mappedQuotes.length,
          })
          : null,
        summary: {
          all: Number(summaryByCategory.all ?? Object.values(summaryByStatus).reduce((sum, value) => sum + value, 0)),
          recognizing: Number(summaryByCategory.recognizing ?? 0),
          sent: Number(summaryByCategory.sent ?? 0),
          legacyImport: Number(summaryByCategory.legacy_import ?? 0),
          productionOrdered: Number(summaryByCategory.production_ordered ?? 0),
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
    }
  })
}
