import { laborJobRoles } from './labor-workspace-access.js'
import crypto from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { businessRecordIdJoin } from './business-record-ids.js'
import type { AppConfig } from '../../shared/config.js'
import { laborCanLinkRelatedQuote } from '../../shared/labor-actions.js'
import { getSessionUser } from './feishu-auth.js'
import { hasPolicyAction } from './permission-policies.js'
import { insertLaborFeishuUpdate } from './labor-outbox.js'
import { insertLaborSaveRecord } from './labor-save-records.js'
import { laborListStatusSql } from './contract-void-status.js'
import {
  applyLaborVisibility,
  contractProductionOrderJoin,
  getWorkspaceRoles,
  hasLaborWorkspaceAccess,
  loadVisibleLaborRow,
} from './labor-workspace-access.js'
import { laborRelatedQuoteId } from './labor-workspace-map.js'
import { payloadFields } from './new-quote-fields.js'
import { lockProductionLaborOrder } from './production-labor-entry.js'
import { parsePositiveInt, parseQuoteSearchTerms, quoteSearchCondition } from './quote-list-query.js'
import { getQuoteByIdOrFeishu, quoteStatusLabels } from './quote-store.js'
import { parseSyncCandidateColumnFilters, type SyncCandidateColumn } from './sync-candidate-query.js'
import { quoteFieldText, quoteFieldsOf, syncCandidateExpressions, syncCandidateFilterConditions } from './quote-sync-utils.js'
import { isTestRecord } from '../../shared/test-records.js'
import { canAccessTestRecord, testRecordListSql } from './test-record-scope.js'
import { assertTransferScope, laborRecordScope } from './labor-transfer-scope.js'

function readQuoteRecordId(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 200) return null
  return value.trim()
}

export function registerLaborLinkQuoteRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get<{
    Params: { recordId: string }
    Querystring: { page?: string; pageSize?: string; query?: string; columnFilters?: string; sortField?: string; sortDirection?: string }
  }>('/api/labor-fee-confirmations/:recordId/related-quote-candidates', async (request, reply) => {
    try {
      if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
      const session = await getSessionUser(request, config, pool)
      if (!session) return reply.code(401).send({ error: 'unauthenticated' })
      const roles = laborJobRoles(await getWorkspaceRoles(pool, session))
      if (!hasLaborWorkspaceAccess(roles)) return reply.code(403).send({ error: 'labor_workspace_forbidden' })
      if (!await hasPolicyAction(pool, session, 'labor', 'labor.related_quote.link')) return reply.code(403).send({ error: 'labor_related_quote_forbidden' })
      const row = await loadVisibleLaborRow(pool, request.params.recordId, roles, session.unionId)
      if (!row) return reply.code(404).send({ error: 'labor_not_found' })
      const currentRelatedId = laborRelatedQuoteId(payloadFields(row.fields))
      if (!laborCanLinkRelatedQuote(roles, row.labor_status)) {
        return reply.code(403).send({ error: 'labor_related_quote_forbidden' })
      }
      const columnFilters = parseSyncCandidateColumnFilters(request.query.columnFilters)
      if (!columnFilters) return reply.code(400).send({ error: 'invalid_column_filters' })
      const page = parsePositiveInt(request.query.page, 1, 10_000)
      const pageSize = parsePositiveInt(request.query.pageSize, 20, 100)
      const sortField = request.query.sortField && request.query.sortField in syncCandidateExpressions
        ? request.query.sortField as SyncCandidateColumn
        : '最后修改'
      const sortDirection = request.query.sortDirection === 'asc' ? 'ASC' : 'DESC'
      const values: Array<string | number | string[]> = []
      const addValue = (value: string) => { values.push(value); return `$${values.length}` }
      const conditions = [
        'q.deleted_at IS NULL',
        testRecordListSql('q', laborRecordScope(row), session.unionId),
        "NULLIF(BTRIM(q.feishu_record_id), '') IS NOT NULL",
        ...syncCandidateFilterConditions(columnFilters, addValue),
      ]
      if (currentRelatedId) conditions.push(`q.feishu_record_id <> ${addValue(currentRelatedId)}`)
      for (const term of parseQuoteSearchTerms(request.query.query)) conditions.push(quoteSearchCondition(term, addValue))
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
        candidates: result.rows.map((item) => {
          const sourceFields = quoteFieldsOf(item).fields
          return {
            recordId: item.feishu_record_id,
            feishuRecordId: item.feishu_record_id,
            businessId: item.business_id ?? null,
            localId: item.id,
            customer: quoteFieldText(sourceFields.SKU) || quoteFieldText(sourceFields.客户名称) || '未填写',
            status: quoteStatusLabels[item.status] ?? item.status,
            description: quoteFieldText(sourceFields.产品描述),
            updatedAt: item.updated_at,
          }
        }),
      }
    } catch (error) {
      request.log.error({ err: error, laborId: request.params.recordId }, 'Labor related quote candidate list failed')
      return reply.code(503).send({ error: 'labor_related_quote_candidates_failed', requestId: request.id })
    }
  })

  app.post<{ Params: { recordId: string }; Body: { quoteRecordId?: unknown } }>('/api/labor-fee-confirmations/:recordId/related-quote', async (request, reply) => {
    try {
      if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
      const session = await getSessionUser(request, config, pool)
      if (!session) return reply.code(401).send({ error: 'unauthenticated' })
      if (!session.userId) return reply.code(403).send({ error: 'labor_related_quote_forbidden' })
      let roles = laborJobRoles(await getWorkspaceRoles(pool, session))
      if (!hasLaborWorkspaceAccess(roles)) return reply.code(403).send({ error: 'labor_workspace_forbidden' })
      if (!await hasPolicyAction(pool, session, 'labor', 'labor.related_quote.link')) return reply.code(403).send({ error: 'labor_related_quote_forbidden' })
      const quoteRecordId = readQuoteRecordId(request.body?.quoteRecordId)
      if (!quoteRecordId) return reply.code(400).send({ error: 'invalid_related_quote_id' })
      const row = await loadVisibleLaborRow(pool, request.params.recordId, roles, session.unionId)
      if (!row) return reply.code(404).send({ error: 'labor_not_found' })
      if (!laborCanLinkRelatedQuote(roles, row.labor_status)) {
        return reply.code(403).send({ error: 'labor_related_quote_forbidden' })
      }
      const quote = await getQuoteByIdOrFeishu(pool, quoteRecordId)
      const quoteFeishuId = typeof quote?.feishu_record_id === 'string' ? quote.feishu_record_id.trim() : ''
      if (!quote || !canAccessTestRecord(quote, session.unionId)) return reply.code(404).send({ error: 'labor_related_quote_not_found' })
      if (!quoteFeishuId) return reply.code(409).send({ error: 'labor_related_quote_missing_record_id' })
      const client = await pool.connect()
      let discard = false
      const onError = () => { discard = true }
      client.on?.('error', onError)
      try {
        await client.query('BEGIN')
        const source = await client.query<{ payload: unknown; feishu_record_id: string | null }>(
          'SELECT payload, feishu_record_id FROM quotes WHERE id = $1 AND deleted_at IS NULL FOR SHARE', [quote.id],
        )
        if (!source.rows[0] || !canAccessTestRecord(source.rows[0], session.unionId)
          || source.rows[0].feishu_record_id !== quoteFeishuId) throw new Error('labor_not_found')
        roles = laborJobRoles(await getWorkspaceRoles(client as unknown as Pool, session))
        if (!await hasPolicyAction(client as unknown as Pool, session, 'labor', 'labor.related_quote.link')) throw new Error('labor_status_changed')
        await lockProductionLaborOrder(client, row.production_quote_id)
        const conditions = ['pq.id = $1', 'l.id = $2', 'pq.deleted_at IS NULL', 'l.deleted_at IS NULL']
        const values: Array<string | number | string[]> = [row.production_quote_id, row.id]
        applyLaborVisibility(conditions, values, roles, session.unionId)
        const current = await client.query<{
          payload: Record<string, unknown>; labor_status: string | null; feishu_record_id: string | null; version: number
        }>(
          `SELECT pq.payload, (${laborListStatusSql}) AS labor_status, pq.feishu_record_id, l.version
             FROM production_quotes pq JOIN labor_fee_confirmations l ON l.production_quote_id = pq.id
             ${contractProductionOrderJoin}
            WHERE ${conditions.join(' AND ')} FOR UPDATE OF pq, l`,
          values,
        )
        const target = current.rows[0]
        roles = laborJobRoles(await getWorkspaceRoles(client as unknown as Pool, session))
        if (!await hasPolicyAction(client as unknown as Pool, session, 'labor', 'labor.related_quote.link')
          || !await loadVisibleLaborRow(client as unknown as Pool, row.id, roles, session.unionId)) {
          throw new Error('labor_status_changed')
        }
        if (!target || !laborCanLinkRelatedQuote(roles, target.labor_status)) throw new Error('labor_status_changed')
        assertTransferScope(isTestRecord(target) ? 'test' : 'regular', source.rows[0], session.unionId)
        const payload = target.payload && typeof target.payload === 'object' ? target.payload : {}
        const currentFields = payload.fields && typeof payload.fields === 'object' && !Array.isArray(payload.fields)
          ? payload.fields as Record<string, unknown>
          : {}
        const currentRelatedId = laborRelatedQuoteId(currentFields)
        if (currentRelatedId === quoteFeishuId) {
          await client.query('ROLLBACK').catch(() => { discard = true })
          return { ok: true, relatedQuoteId: quoteFeishuId }
        }
        const nextPayload = { ...payload, fields: { ...currentFields, 关联报价ID: quoteFeishuId } }
        const nextVersion = Number(target.version) + 1
        const writeFeishu = Boolean(target.feishu_record_id)
        if (writeFeishu) {
          await client.query(
            `UPDATE production_quotes SET payload = $2, sync_status = 'pending' WHERE id = $1`,
            [row.production_quote_id, nextPayload],
          )
          await client.query(
            `UPDATE labor_fee_confirmations SET snapshot = $2, quote_id = $3, version = $4, sync_status = 'pending' WHERE id = $1`,
            [row.id, JSON.stringify({ fields: nextPayload.fields }), quote.id, nextVersion],
          )
          await insertLaborFeishuUpdate(client, {
            laborId: row.id,
            productionQuoteId: row.production_quote_id,
            recordId: target.feishu_record_id!,
            fields: { 关联报价ID: quoteFeishuId },
            idempotencyKey: `feishu.new_quote.labor-link:${row.id}:v${nextVersion}`,
          })
        } else {
          await client.query('UPDATE production_quotes SET payload = $2 WHERE id = $1', [row.production_quote_id, nextPayload])
          await client.query(
            'UPDATE labor_fee_confirmations SET snapshot = $2, quote_id = $3, version = $4 WHERE id = $1',
            [row.id, JSON.stringify({ fields: nextPayload.fields }), quote.id, nextVersion],
          )
        }
        await client.query(
          'INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, before_value, after_value, source) VALUES ($1, $2, \'labor.related_quote.link\', \'labor_fee_confirmation\', $3, $4, $5, \'web\')',
          [crypto.randomUUID(), session.userId, row.id, { 关联报价ID: currentRelatedId }, { 关联报价ID: quoteFeishuId, quoteId: quote.id }],
        )
        await insertLaborSaveRecord(client, {
          laborId: row.id,
          actorId: session.userId,
          action: 'labor.related_quote.link',
          beforeValue: { 关联报价ID: laborRelatedQuoteId(currentFields) },
          afterValue: { 关联报价ID: quoteFeishuId },
        })
        await client.query('COMMIT')
        return { ok: true, relatedQuoteId: quoteFeishuId }
      } catch (error) {
        await client.query('ROLLBACK').catch(() => { discard = true })
        throw error
      } finally {
        client.removeListener?.('error', onError)
        client.release(discard)
      }
    } catch (error) {
      if (error instanceof Error && error.message === 'labor_status_changed') {
        return reply.code(409).send({ error: error.message })
      }
      if (error instanceof Error && error.message === 'sync_record_scope_mismatch') return reply.code(409).send({ error: error.message })
      if (error instanceof Error && error.message === 'labor_not_found') return reply.code(404).send({ error: 'labor_related_quote_not_found' })
      request.log.error({ err: error, laborId: request.params.recordId }, 'Labor related quote link failed')
      return reply.code(500).send({ error: 'labor_related_quote_link_failed', requestId: request.id })
    }
  })
}
