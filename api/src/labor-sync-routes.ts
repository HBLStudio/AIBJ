import { laborJobRoles } from './labor-workspace-access.js'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import { businessRecordIdJoin } from './business-record-ids.js'
import type { AppConfig } from '../../shared/config.js'
import { parseJsonArray } from '../../shared/json.js'
import { hasLaborQuoterPowers } from '../../shared/labor-actions.js'
import { getSessionUser } from './feishu-auth.js'
import { laborListStatusSql } from './contract-void-status.js'
import { applyLaborSyncFromSource } from './labor-sync-apply.js'
import {
  laborCanSync,
  laborSyncCandidateExpressions,
  laborSyncCandidateFromSql,
  laborSyncCandidateMaterialSql,
  laborSyncCandidateSearchCondition,
  laborSyncCandidateStyleSql,
  laborSyncCastingWeight,
  laborSyncPairError,
  laborSyncWorkingPair,
  loadLaborSyncSourceRows,
} from './labor-sync-utils.js'
import { applyLaborVisibility, getWorkspaceRoles, hasLaborWorkspaceAccess, loadVisibleLaborRow } from './labor-workspace-access.js'
import { payloadFields } from './new-quote-fields.js'
import { parsePositiveInt, parseQuoteSearchTerms } from './quote-list-query.js'
import { parseSyncCandidateColumnFilters, type SyncCandidateColumn } from './sync-candidate-query.js'
import { quoteFieldText, quoteFieldsOf, syncCandidateFilterConditions } from './quote-sync-utils.js'
import { syncNoteViewer } from './quote-sync-notes.js'
import { testRecordListSql } from './test-record-scope.js'
import { assertLaborTransferRows, laborRecordScope } from './labor-transfer-scope.js'

function normalizeRecordIds(value: unknown) {
  if (!Array.isArray(value) || !value.length || value.length > 100 || !value.every((item) => typeof item === 'string' && Boolean(item.trim()) && item.trim().length <= 200)) return null
  const recordIds = [...new Set(value.map((item) => (item as string).trim()))]
  return recordIds.length ? recordIds : null
}

function readSourceRecordId(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 200) return null
  return value.trim()
}

type LaborSyncDenied = {
  error: 'unauthenticated' | 'labor_workspace_forbidden' | 'labor_not_found' | 'labor_sync_forbidden' | 'labor_sync_material_style_mismatch'
  status: 401 | 403 | 404 | 409
}

async function loadLaborSyncTarget(
  pool: Pool,
  config: AppConfig,
  request: FastifyRequest,
  recordId: string,
): Promise<
  | LaborSyncDenied
  | {
      session: NonNullable<Awaited<ReturnType<typeof getSessionUser>>>
      roles: Awaited<ReturnType<typeof getWorkspaceRoles>>
      row: NonNullable<Awaited<ReturnType<typeof loadVisibleLaborRow>>>
      material: string
      style: string
    }
> {
  const session = await getSessionUser(request, config, pool)
  if (!session) return { error: 'unauthenticated' as const, status: 401 as const }
  const roles = laborJobRoles(await getWorkspaceRoles(pool, session))
  if (!hasLaborWorkspaceAccess(roles)) return { error: 'labor_workspace_forbidden' as const, status: 403 as const }
  const row = await loadVisibleLaborRow(pool, recordId, roles, session.unionId)
  if (!row) return { error: 'labor_not_found' as const, status: 404 as const }
  if (!laborCanSync(roles, row.labor_status, { actorUnionId: session.unionId, assignedQuoterUnionId: row.quoter_union_id })) {
    return { error: 'labor_sync_forbidden' as const, status: 403 as const }
  }
  const { material, style } = await laborSyncWorkingPair(pool, payloadFields(row.fields))
  if (!material || !style) return { error: 'labor_sync_material_style_mismatch' as const, status: 409 as const }
  return { session, roles, row, material, style }
}

export function registerLaborSyncRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.post<{ Body: { recordIds?: unknown } }>('/api/labor-fee-confirmations/batch-sync/preview', async (request, reply) => {
    try {
      if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
      const session = await getSessionUser(request, config, pool)
      if (!session) return reply.code(401).send({ error: 'unauthenticated' })
      const roles = laborJobRoles(await getWorkspaceRoles(pool, session))
      if (!hasLaborWorkspaceAccess(roles)) return reply.code(403).send({ error: 'labor_workspace_forbidden' })
      if (!hasLaborQuoterPowers(roles)) return reply.code(403).send({ error: 'labor_sync_forbidden' })
      const recordIds = normalizeRecordIds(request.body?.recordIds)
      if (!recordIds) return reply.code(400).send({ error: 'invalid_batch_quote_selection' })
      const targets: Array<{ recordId: string; item: string; customer: string; material: string; style: string }> = []
      let material = ''
      let style = ''
      let recordScope: string | undefined
      for (const recordId of recordIds) {
        const row = await loadVisibleLaborRow(pool, recordId, roles, session.unionId)
        if (!row) return reply.code(404).send({ error: 'labor_not_found' })
        const currentScope = laborRecordScope(row)
        if (recordScope !== undefined && recordScope !== currentScope) return reply.code(409).send({ error: 'sync_record_scope_mismatch' })
        recordScope = currentScope
        if (!laborCanSync(roles, row.labor_status, { actorUnionId: session.unionId, assignedQuoterUnionId: row.quoter_union_id })) {
          return reply.code(409).send({ error: 'labor_batch_sync_material_style_mismatch' })
        }
        const pair = await laborSyncWorkingPair(pool, payloadFields(row.fields))
        if (!pair.material || !pair.style) return reply.code(409).send({ error: 'labor_batch_sync_material_style_mismatch' })
        if (material && (material !== pair.material || style !== pair.style)) {
          return reply.code(409).send({ error: 'labor_batch_sync_material_style_mismatch' })
        }
        material = pair.material
        style = pair.style
        const fields = payloadFields(row.fields)
        targets.push({
          recordId,
          item: quoteFieldText(fields.SKU) || '未填写',
          customer: quoteFieldText(fields.客户名称) || '未填写',
          material: pair.material,
          style: pair.style,
        })
      }
      return { candidateRecordId: recordIds[0], material, style, targets }
    } catch (error) {
      request.log.error({ err: error }, 'Labor batch sync preview failed')
      return reply.code(503).send({ error: 'labor_batch_sync_preview_failed', requestId: request.id })
    }
  })

  app.get<{
    Params: { recordId: string }
    Querystring: { page?: string; pageSize?: string; query?: string; columnFilters?: string; sortField?: string; sortDirection?: string; excludedRecordIds?: string }
  }>('/api/labor-fee-confirmations/:recordId/sync-candidates', async (request, reply) => {
    try {
      if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
      const loaded = await loadLaborSyncTarget(pool, config, request, request.params.recordId)
      if ('error' in loaded) return reply.code(loaded.status).send({ error: loaded.error })
      const columnFilters = parseSyncCandidateColumnFilters(request.query.columnFilters)
      if (!columnFilters) return reply.code(400).send({ error: 'invalid_column_filters' })
      const excludedRecordIds = request.query.excludedRecordIds === undefined
        ? []
        : normalizeRecordIds(parseJsonArray(request.query.excludedRecordIds, { maxItems: 100, maxChars: 20_000 }))
      if (!excludedRecordIds) return reply.code(400).send({ error: 'invalid_batch_quote_selection' })
      const page = parsePositiveInt(request.query.page, 1, 10_000)
      const pageSize = parsePositiveInt(request.query.pageSize, 20, 100)
      const sortField = request.query.sortField && request.query.sortField in laborSyncCandidateExpressions
        ? request.query.sortField as SyncCandidateColumn
        : '最后修改'
      const sortDirection = request.query.sortDirection === 'asc' ? 'ASC' : 'DESC'
      const values: Array<string | number | string[]> = [loaded.material, loaded.style, loaded.row.id]
      const addValue = (value: string) => { values.push(value); return `$${values.length}` }
      const conditions = [
        'pq.deleted_at IS NULL',
        'l.deleted_at IS NULL',
        testRecordListSql('pq', laborRecordScope(loaded.row), loaded.session.unionId),
        `${laborSyncCandidateMaterialSql} = $1`,
        `${laborSyncCandidateStyleSql} = $2`,
        'l.id <> $3::uuid',
        ...syncCandidateFilterConditions(columnFilters, addValue, laborSyncCandidateExpressions),
      ]
      applyLaborVisibility(conditions, values, loaded.roles, loaded.session.unionId)
      if (excludedRecordIds.length) {
        const excludedConditions = excludedRecordIds.map((recordId) => `(l.id::text = ${addValue(recordId)} OR pq.feishu_record_id = ${addValue(recordId)} OR pq.id::text = ${addValue(recordId)})`)
        conditions.push(`NOT (${excludedConditions.join(' OR ')})`)
      }
      for (const term of parseQuoteSearchTerms(request.query.query)) conditions.push(laborSyncCandidateSearchCondition(term, addValue))
      const where = conditions.join(' AND ')
      const totalResult = await pool.query<{ total: string }>(`SELECT COUNT(*)::text AS total FROM ${laborSyncCandidateFromSql} WHERE ${where}`, values)
      const listValues = [...values, String(pageSize), String((page - 1) * pageSize)]
      const result = await pool.query(
        `SELECT l.id, pq.feishu_record_id, labor_business.business_id AS business_id, (${laborListStatusSql}) AS labor_status, l.updated_at, l.created_at, pq.payload
         FROM ${laborSyncCandidateFromSql}
         ${businessRecordIdJoin('labor_business', 'labor', 'l.id')}
         WHERE ${where}
         ORDER BY ${laborSyncCandidateExpressions[sortField]} ${sortDirection}, l.id DESC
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
            customer: quoteFieldText(sourceFields.SKU) || quoteFieldText(sourceFields.客户名称) || '未填写',
            status: row.labor_status || '',
            description: quoteFieldText(sourceFields.生产要求),
            updatedAt: row.updated_at,
          }
        }),
      }
    } catch (error) {
      request.log.error({ err: error, laborId: request.params.recordId }, 'Labor sync candidate list request failed')
      return reply.code(503).send({ error: 'sync_candidates_load_failed', requestId: request.id })
    }
  })

  app.post<{ Params: { recordId: string }; Body: { sourceRecordId?: unknown } }>('/api/labor-fee-confirmations/:recordId/sync-preview', async (request, reply) => {
    try {
      if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
      const sourceRecordId = readSourceRecordId(request.body?.sourceRecordId)
      if (!sourceRecordId) return reply.code(400).send({ error: 'sync_source_required' })
      const loaded = await loadLaborSyncTarget(pool, config, request, request.params.recordId)
      if ('error' in loaded) return reply.code(loaded.status).send({ error: loaded.error })
      const source = await loadVisibleLaborRow(pool, sourceRecordId, loaded.roles, loaded.session.unionId)
      if (!source) return reply.code(404).send({ error: 'labor_not_found' })
      assertLaborTransferRows(loaded.row, source, loaded.session.unionId)
      const sourcePair = await laborSyncWorkingPair(pool, payloadFields(source.fields))
      const pairError = laborSyncPairError(loaded.material, loaded.style, sourcePair.material, sourcePair.style)
      if (pairError) return reply.code(409).send({ error: pairError })
      const loadedSource = await loadLaborSyncSourceRows(pool, source, loaded.material, loaded.style)
      return {
        source: {
          recordId: source.feishu_record_id ?? source.id,
          customer: quoteFieldText(loadedSource.sourceFields.SKU) || quoteFieldText(loadedSource.sourceFields.客户名称) || '未填写',
          updatedAt: source.updated_at,
        },
        castingWeight: laborSyncCastingWeight(loadedSource.sourceFields),
        rows: loadedSource.rows,
      }
    } catch (error) {
      if (error instanceof Error && error.message === 'sync_record_scope_mismatch') return reply.code(409).send({ error: error.message })
      if (error instanceof Error && error.message === 'labor_not_found') return reply.code(404).send({ error: error.message })
      request.log.error({ err: error, laborId: request.params.recordId }, 'Labor sync preview failed')
      return reply.code(503).send({ error: 'labor_sync_preview_failed', requestId: request.id })
    }
  })

  app.post<{ Params: { recordId: string }; Body: { sourceRecordId?: unknown } }>('/api/labor-fee-confirmations/:recordId/sync-apply', async (request, reply) => {
    try {
      if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
      const sourceRecordId = readSourceRecordId(request.body?.sourceRecordId)
      if (!sourceRecordId) return reply.code(400).send({ error: 'sync_source_required' })
      const loaded = await loadLaborSyncTarget(pool, config, request, request.params.recordId)
      if ('error' in loaded) return reply.code(loaded.status).send({ error: loaded.error })
      const source = await loadVisibleLaborRow(pool, sourceRecordId, loaded.roles, loaded.session.unionId)
      if (!source) return reply.code(404).send({ error: 'labor_not_found' })
      assertLaborTransferRows(loaded.row, source, loaded.session.unionId)
      const sourcePair = await laborSyncWorkingPair(pool, payloadFields(source.fields))
      const pairError = laborSyncPairError(loaded.material, loaded.style, sourcePair.material, sourcePair.style)
      if (pairError) return reply.code(409).send({ error: pairError })
      const loadedSource = await loadLaborSyncSourceRows(pool, source, loaded.material, loaded.style)
      await applyLaborSyncFromSource(pool, {
        session: loaded.session,
        roles: loaded.roles,
        row: loaded.row,
        material: loaded.material,
        style: loaded.style,
        sourceFields: loadedSource.sourceFields,
        sourceRows: loadedSource.rows,
        sourceId: source.id,
        noteViewer: await syncNoteViewer(pool, loaded.session, 'labor'),
      })
      return { ok: true }
    } catch (error) {
      const code = error instanceof Error ? error.message : ''
      if (code === 'labor_not_found') return reply.code(404).send({ error: code })
      if (code === 'sync_record_scope_mismatch' || code === 'labor_status_changed' || code === 'labor_sync_material_style_mismatch') {
        return reply.code(409).send({ error: code })
      }
      if (code.startsWith('detail_')) return reply.code(400).send({ error: code })
      request.log.error({ err: error, laborId: request.params.recordId }, 'Labor sync apply failed')
      return reply.code(503).send({ error: 'labor_sync_apply_failed', requestId: request.id })
    }
  })
}
