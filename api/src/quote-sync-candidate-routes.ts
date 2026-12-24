import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { businessRecordIdJoin } from './business-record-ids.js'
import type { AppConfig } from '../../shared/config.js'
import { getSessionUser } from './feishu-auth.js'
import { getQuoteScope, quoteBelongsToScope, quoteCanSync, quoteCanWrite, quoteScopeCondition, quoteWorkflowScope } from './quote-access.js'
import { getQuoteByIdOrFeishu, quoteRowFromDb, quoteStatusLabels } from './quote-store.js'
import { parsePositiveInt, parseQuoteSearchTerms } from './quote-list-query.js'
import { parseSyncCandidateColumnFilters, type SyncCandidateColumn } from './sync-candidate-query.js'
import { sameQuoteSyncMaterialGroup } from '../../shared/quote-sync.js'
import { quoteFieldText, quoteFieldsOf, quoteSyncCandidateSearchCondition, quoteSyncMaterialSqlCondition, quoteSyncTargetError, syncCandidateExpressions, syncCandidateFilterConditions } from './quote-sync-utils.js'
import { parseJsonArray } from '../../shared/json.js'
import { quoteSyncLaborCandidates } from './quote-sync-labor-candidates.js'
import { testRecordListSql, testRecordScopeError, testRecordScopedListSql } from './test-record-scope.js'
import { quoteRecordRangeError } from './quote-test-record-scope.js'

function normalizeRecordIds(value: unknown) {
  if (!Array.isArray(value) || !value.length || value.length > 100 || !value.every((item) => typeof item === 'string' && Boolean(item.trim()) && item.trim().length <= 200)) return null
  const recordIds = [...new Set(value.map((item) => (item as string).trim()))]
  return recordIds.length ? recordIds : null
}

export function registerQuoteSyncCandidateRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get<{ Params: { recordId: string }; Querystring: { scope?: string; sourceType?: string; page?: string; pageSize?: string; query?: string; columnFilters?: string; sortField?: string; sortDirection?: string; excludedRecordIds?: string } }>('/api/quotes/:recordId/sync-candidates', async (request, reply) => {
    try {
      const session = await getSessionUser(request, config, pool)
      if (!session) return reply.code(401).send({ error: 'unauthenticated' })
      if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
      const scopeError = testRecordScopeError(request.query.scope, session.unionId)
      if (scopeError) return reply.code(scopeError.statusCode).send({ error: scopeError.error })
      const scope = quoteWorkflowScope(await getQuoteScope(pool, session))
      if (!quoteCanSync(scope)) return reply.code(403).send({ error: 'quote_sync_forbidden' })
      const target = await getQuoteByIdOrFeishu(pool, request.params.recordId)
      if (!target || !await quoteBelongsToScope(pool, scope, target)) return reply.code(404).send({ error: 'quote_not_found' })
      const rangeError = quoteRecordRangeError(request.query.scope, session.unionId, target)
      if (rangeError) return reply.code(rangeError.statusCode).send({ error: rangeError.error })
      if (!await quoteCanWrite(pool, scope, target)) return reply.code(403).send({ error: 'quote_read_only' })
      const { fields } = quoteFieldsOf(target)
      const targetError = quoteSyncTargetError(quoteFieldText(fields.材质), quoteFieldText(fields.款式))
      if (targetError) return reply.code(409).send({ error: targetError })
      const columnFilters = parseSyncCandidateColumnFilters(request.query.columnFilters)
      if (!columnFilters) return reply.code(400).send({ error: 'invalid_column_filters' })
      if (request.query.sourceType !== undefined && request.query.sourceType !== 'quote' && request.query.sourceType !== 'labor') return reply.code(400).send({ error: 'sync_source_type_invalid' })
      if (request.query.sourceType === 'labor') return await quoteSyncLaborCandidates(pool, {
        material: quoteFieldText(fields.材质), style: quoteFieldText(fields.款式), query: request.query, filters: columnFilters,
        unionId: session.unionId,
      })
      const excludedRecordIds = request.query.excludedRecordIds === undefined ? [] : normalizeRecordIds(parseJsonArray(request.query.excludedRecordIds, { maxItems: 100, maxChars: 20_000 }))
      if (!excludedRecordIds) return reply.code(400).send({ error: 'invalid_batch_quote_selection' })
      const page = parsePositiveInt(request.query.page, 1, 10_000)
      const pageSize = parsePositiveInt(request.query.pageSize, 20, 100)
      const sortField = request.query.sortField && request.query.sortField in syncCandidateExpressions ? request.query.sortField as SyncCandidateColumn : '最后修改'
      const sortDirection = request.query.sortDirection === 'asc' ? 'ASC' : 'DESC'
      const values: string[] = [quoteFieldText(fields.款式), target.id]
      const addValue = (value: string) => { values.push(value); return `$${values.length}` }
      const scopeCondition = quoteScopeCondition(scope, addValue)
      const conditions = [
        'q.deleted_at IS NULL',
        testRecordListSql('q', request.query.scope, scope.unionId),
        `q.payload #>> '{fields,款式}' = $1`,
        'q.id <> $2',
        quoteSyncMaterialSqlCondition(addValue, quoteFieldText(fields.材质)),
        scopeCondition ?? 'true',
        ...syncCandidateFilterConditions(columnFilters, addValue),
      ]
      if (excludedRecordIds.length) {
        const excludedConditions = excludedRecordIds.map((recordId) => `(q.id::text = ${addValue(recordId)} OR q.feishu_record_id = ${addValue(recordId)})`)
        conditions.push(`NOT (${excludedConditions.join(' OR ')})`)
      }
      for (const term of parseQuoteSearchTerms(request.query.query)) conditions.push(quoteSyncCandidateSearchCondition(term, addValue))
      const where = conditions.join(' AND ')
      const totalResult = await pool.query<{ total: string }>(`SELECT COUNT(*)::text AS total FROM quotes q WHERE ${where}`, values)
      const listValues = [...values, String(pageSize), String((page - 1) * pageSize)]
      const result = await pool.query(
        `SELECT q.id, q.feishu_record_id, quote_business.business_id AS business_id, q.status, q.created_at, q.updated_at, q.payload
         FROM quotes q
         ${businessRecordIdJoin('quote_business', 'quotation', 'q.id')}
         WHERE ${where}
         ORDER BY ${syncCandidateExpressions[sortField]} ${sortDirection}, q.id DESC
         LIMIT $${listValues.length - 1} OFFSET $${listValues.length}`,
        listValues,
      )
      return {
        page,
        pageSize,
        total: Number(totalResult.rows[0]?.total ?? 0),
        candidates: result.rows.map((row) => {
          const sourceFields = quoteFieldsOf(row).fields
          return {
            recordId: row.feishu_record_id ?? row.id,
            feishuRecordId: row.feishu_record_id ?? null,
            businessId: row.business_id ?? null,
            localId: row.id,
            customer: quoteFieldText(sourceFields.客户名称) || '未填写',
            status: quoteStatusLabels[row.status] ?? row.status,
            description: quoteFieldText(sourceFields.产品描述),
            updatedAt: row.updated_at,
          }
        }),
      }
    } catch (error) {
      request.log.error({ err: error, quoteId: request.params.recordId }, 'Sync candidate list request failed')
      return reply.code(503).send({ error: 'sync_candidates_load_failed', requestId: request.id })
    }
  })

  app.post<{ Querystring: { scope?: string }; Body: { recordIds?: string[] } }>('/api/quotes/batch-sync/preview', async (request, reply) => {
    try {
      const session = await getSessionUser(request, config, pool)
      if (!session) return reply.code(401).send({ error: 'unauthenticated' })
      if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
      const scopeError = testRecordScopeError(request.query.scope, session.unionId)
      if (scopeError) return reply.code(scopeError.statusCode).send({ error: scopeError.error })
      const recordIds = normalizeRecordIds(request.body?.recordIds)
      if (!recordIds) return reply.code(400).send({ error: 'invalid_batch_quote_selection' })
      const scope = quoteWorkflowScope(await getQuoteScope(pool, session))
      if (!quoteCanSync(scope)) return reply.code(403).send({ error: 'quote_sync_forbidden' })
      const targets: Array<{ recordId: string; item: string; customer: string; material: string; style: string }> = []
      let material = ''
      let style = ''
      for (const recordId of recordIds) {
        const quote = await getQuoteByIdOrFeishu(pool, recordId)
        if (!quote || !await quoteBelongsToScope(pool, scope, quote)) return reply.code(404).send({ error: 'quote_not_found' })
        const rangeError = quoteRecordRangeError(request.query.scope, session.unionId, quote)
        if (rangeError) return reply.code(rangeError.statusCode).send({ error: rangeError.error })
        if (!await quoteCanWrite(pool, scope, quote)) return reply.code(403).send({ error: 'quote_read_only' })
        const fields = quoteFieldsOf(quote).fields
        const quoteMaterial = quoteFieldText(fields.材质)
        const quoteStyle = quoteFieldText(fields.款式)
        const targetError = quoteSyncTargetError(quoteMaterial, quoteStyle)
        if (targetError) return reply.code(409).send({ error: targetError })
        if (style && style !== quoteStyle) return reply.code(409).send({ error: 'batch_sync_material_style_mismatch' })
        if (material && !sameQuoteSyncMaterialGroup(material, quoteMaterial)) return reply.code(409).send({ error: 'batch_sync_material_style_mismatch' })
        if (!material) material = quoteMaterial
        style = quoteStyle
        const row = quoteRowFromDb(quote)
        targets.push({ recordId, item: row.item, customer: row.customer, material: quoteMaterial, style: quoteStyle })
      }
      return { candidateQuoteId: recordIds[0], material, style, targets }
    } catch (error) {
      request.log.error({ err: error }, 'Batch sync preview failed')
      return reply.code(503).send({ error: 'batch_sync_preview_failed', requestId: request.id })
    }
  })

}
