import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { validateQuoteCalculationInputs } from '../../shared/quote-calculation.js'
import { jsonbParam } from '../../shared/json.js'
import { resolveQuotePricing } from './quote-pricing.js'
import { getSessionUser } from './feishu-auth.js'
import { getQuoteScope, quoteBelongsToScope, quoteCanSync, quoteCanWrite, quoteWorkflowScope } from './quote-access.js'
import { getQuoteByIdOrFeishu } from './quote-store.js'
import { parseQuotePayload } from './quote-payload.js'
import { quoteFieldText, quoteSyncPairError, mergeQuoteSyncStoredRows } from './quote-sync-utils.js'
import { enqueueQuoteApprovedUpdatedNotification } from './quote-approved-updated-notifications.js'
import { enqueueQuoteProductUpdate, insertQuoteSaveRecord } from './quote-save-records.js'
import { castingFeeSuppressedFromRows, ensureCastingFeeRow } from './quote-detail-rows.js'
import { quoteSyncFields } from './quote-sync-fields.js'
import { copySyncNotes, loadSyncNotes, syncNoteViewer } from './quote-sync-notes.js'
import { testRecordScopeError } from './test-record-scope.js'
import { assertQuoteSyncSourceRange, quoteRecordRangeError } from './quote-test-record-scope.js'

export function registerQuoteSyncApplyRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.post<{ Params: { recordId: string }; Querystring: { scope?: string }; Body: unknown }>('/api/quotes/:recordId/sync-drafts/apply', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const scopeError = testRecordScopeError(request.query.scope, session.unionId)
    if (scopeError) return reply.code(scopeError.statusCode).send({ error: scopeError.error })
    const body = request.body && typeof request.body === 'object' ? request.body as Record<string, unknown> : {}
    const draftId = typeof body.draftId === 'string' ? body.draftId.trim() : ''
    if (!draftId) return reply.code(400).send({ error: 'sync_draft_required' })
    const scope = quoteWorkflowScope(await getQuoteScope(pool, session))
    if (!quoteCanSync(scope)) return reply.code(403).send({ error: 'quote_sync_forbidden' })
    const target = await getQuoteByIdOrFeishu(pool, request.params.recordId)
    if (!target || !await quoteBelongsToScope(pool, scope, target)) return reply.code(404).send({ error: 'quote_not_found' })
    const rangeError = quoteRecordRangeError(request.query.scope, session.unionId, target)
    if (rangeError) return reply.code(rangeError.statusCode).send({ error: rangeError.error })
    const noteViewers = { quote: await syncNoteViewer(pool, session, 'quote'), labor: await syncNoteViewer(pool, session, 'labor') }
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const draftResult = await client.query<{ source_quote_id: string | null; source_labor_id: string | null; source_version: number; material: string; style: string; source_fields: Record<string, unknown>; source_rows: unknown; created_by: string | null; applied_at: string | null; applied_version: number | null; active: boolean }>(
        `SELECT source_quote_id, source_labor_id, source_version, material, style, source_fields, source_rows, created_by,
                applied_at, applied_version, expires_at > now() AS active
         FROM quote_sync_drafts WHERE id = $1 AND target_quote_id = $2 FOR UPDATE`,
        [draftId, target.id],
      )
      if (!draftResult.rowCount) throw new Error('sync_draft_not_found')
      if (draftResult.rows[0]!.created_by && draftResult.rows[0]!.created_by !== session.userId && !scope.isSuperAdmin) throw new Error('sync_draft_forbidden')
      const draft = draftResult.rows[0]!
      await assertQuoteSyncSourceRange(client, { ...draft, unionId: session.unionId, scope: request.query.scope })
      if (draft.applied_at) {
        if (draft.applied_version === null) throw new Error('sync_draft_already_applied')
        await client.query('COMMIT')
        return { applied: true, draftId, version: Number(draft.applied_version) }
      }
      if (!draft.active) throw new Error('sync_draft_not_found')
      const locked = await client.query<{ payload: unknown; version: number; status: string }>('SELECT payload, version, status FROM quotes WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [target.id])
      if (!locked.rowCount) throw new Error('quote_not_found')
      const currentTarget = { ...target, ...locked.rows[0]! }
      if (!await quoteBelongsToScope(client, scope, currentTarget) || !await quoteCanWrite(client, scope, currentTarget)) throw new Error('quote_read_only')
      if (quoteRecordRangeError(request.query.scope, session.unionId, currentTarget)) throw new Error('sync_record_scope_mismatch')
      const currentPayload = parseQuotePayload(locked.rows[0]!.payload)
      const previousFields = { ...currentPayload.fields }
      const currentFields = quoteSyncFields(currentPayload.fields, draft.source_fields)
      const currentMaterial = quoteFieldText(currentFields.材质)
      const currentStyle = quoteFieldText(currentFields.款式)
      const pairError = quoteSyncPairError(currentMaterial, currentStyle, quoteFieldText(draft.source_fields.材质), quoteFieldText(draft.source_fields.款式) || draft.style)
      if (pairError) throw new Error(pairError)
      const targetRowsResult = await client.query<{ rows: unknown; casting_fee_suppressed: boolean }>('SELECT rows, casting_fee_suppressed FROM quote_detail_sets WHERE quote_id = $1', [target.id])
      const rows = mergeQuoteSyncStoredRows(
        targetRowsResult.rows[0]?.rows,
        draft.source_rows,
        currentMaterial,
        currentStyle,
        quoteFieldText(draft.source_fields.材质),
      )
      currentPayload.fields = currentFields
      const version = Number(locked.rows[0]!.version) + 1
      currentFields.本地版本 = version
      const castingFeeSuppressed = castingFeeSuppressedFromRows(rows)
      const repairedRows = rows.some((row) => row.groupKey === '倒模费')
        ? rows
        : ensureCastingFeeRow(rows, currentFields, currentMaterial, currentStyle, castingFeeSuppressed)
      const pricing = await resolveQuotePricing(client, {
        ...target,
        payload: currentPayload,
        version,
        status: locked.rows[0]!.status,
      }, repairedRows)
      const validationError = validateQuoteCalculationInputs(currentMaterial, pricing.calculation.inputs.fields, pricing.calculation.inputs.rows)
      if (validationError) throw new Error(validationError)
      currentFields.半成品重量 = pricing.semiFinishedWeight
      const calculation = pricing.calculation
      await client.query('UPDATE quotes SET payload = $2, version = $3, final_amount = $4, updated_at = now(), sync_status = \'pending\' WHERE id = $1', [target.id, currentPayload, version, calculation.result.toFixed(2)])
      await client.query('INSERT INTO quote_detail_sets (quote_id, version, rows, casting_fee_suppressed, updated_by) VALUES ($1, 1, $2, $3, $4) ON CONFLICT (quote_id) DO UPDATE SET version = quote_detail_sets.version + 1, rows = EXCLUDED.rows, casting_fee_suppressed = EXCLUDED.casting_fee_suppressed, updated_by = EXCLUDED.updated_by, updated_at = now()', [target.id, jsonbParam(repairedRows), castingFeeSuppressed, session.userId])
      await client.query('INSERT INTO quote_calculations (quote_id, version, result_amount, inputs, rule_version) VALUES ($1, $2, $3, $4, $5)', [target.id, version, calculation.result.toFixed(2), calculation, calculation.ruleVersion])
      await client.query('INSERT INTO quote_snapshots (quote_id, version, payload) VALUES ($1, $2, $3)', [target.id, version, currentPayload])
      const noteSource = draft.source_labor_id
        ? { type: 'labor' as const, id: draft.source_labor_id }
        : { type: 'quote' as const, id: draft.source_quote_id! }
      if (noteSource.type === 'quote') {
        const currentSource = await getQuoteByIdOrFeishu(client, noteSource.id)
        if (!currentSource || !await quoteBelongsToScope(client, scope, currentSource)) throw new Error('quote_not_found')
      }
      const copiedNotes = await copySyncNotes(client, { type: 'quote', id: target.id }, await loadSyncNotes(client, noteSource, noteViewers[noteSource.type]))
      await insertQuoteSaveRecord(client, {
        quoteId: target.id,
        actorId: session.userId,
        action: 'quote.sync.apply',
        version,
        beforeValue: { fields: previousFields },
        afterValue: { sourceType: draft.source_labor_id ? 'labor' : 'quote', sourceQuoteId: draft.source_quote_id, sourceLaborId: draft.source_labor_id, sourceVersion: draft.source_version, version, 半成品重量: currentFields.半成品重量, 倒模重量: currentFields.倒模重量, copiedNotes },
      })
      await enqueueQuoteProductUpdate(client, {
        quoteId: target.id,
        version,
        idempotencyKey: `feishu.quote.sync:${target.id}:${version}`,
      })
      await enqueueQuoteApprovedUpdatedNotification(client, config, {
        quoteId: target.id,
        status: locked.rows[0]!.status,
        version,
        feishuRecordId: target.feishu_record_id,
        salespersonUnionId: target.salesperson_union_id,
        operatorUnionId: session.unionId,
        operatorName: session.name,
      })
      await client.query('UPDATE quote_sync_drafts SET applied_at = now(), applied_version = $2 WHERE id = $1', [draftId, version])
      await client.query('COMMIT')
      return { applied: true, draftId, version }
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError) => request.log.error({ err: rollbackError, quoteId: target.id }, 'Quote sync rollback failed'))
      const code = error instanceof Error ? error.message : ''
      if (code === 'sync_draft_not_found') return reply.code(404).send({ error: code })
      if (code === 'sync_draft_forbidden') return reply.code(403).send({ error: code })
      if (code === 'sync_draft_already_applied') return reply.code(409).send({ error: code })
      if (code === 'sync_record_scope_mismatch') return reply.code(409).send({ error: code })
      if (code === 'quote_read_only') return reply.code(403).send({ error: code })
      if (code === 'quote_stone_weight_required' || code === 'quote_casting_weight_invalid') return reply.code(400).send({ error: code })
      if (code === 'sync_material_style_mismatch' || code === 'sync_material_not_allowed' || code === 'sync_material_group_mismatch') return reply.code(409).send({ error: code })
      if (code === 'quote_not_found') return reply.code(404).send({ error: code })
      request.log.error({ err: error, quoteId: target.id, draftId }, 'Sync draft apply failed')
      return reply.code(500).send({ error: 'sync_draft_apply_failed', requestId: request.id })
    } finally { client.release() }
  })
}
