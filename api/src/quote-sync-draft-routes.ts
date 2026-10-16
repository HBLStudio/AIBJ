import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { Pool, PoolClient } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { validateQuoteCalculationInputs } from '../../shared/quote-calculation.js'
import { resolveQuotePricing } from './quote-pricing.js'
import { getSessionUser } from './feishu-auth.js'
import { getQuoteScope, quoteBelongsToScope, quoteCanSync, quoteCanWrite, quoteScopeCondition } from './quote-access.js'
import { getQuoteByIdOrFeishu, quoteRowFromDb, quoteStatusLabels } from './quote-store.js'
import { parsePositiveInt, parseQuoteSearchTerms } from './quote-list-query.js'
import { parseSyncCandidateColumnFilters, type SyncCandidateColumn } from './sync-candidate-query.js'
import { parseQuotePayload } from './quote-payload.js'
import { sameQuoteSyncMaterialGroup } from '../../shared/quote-sync.js'
import { quoteFieldText, quoteFieldsOf, quoteSyncMaterialSqlCondition, quoteSyncPairError, quoteSyncTargetError, mergeQuoteSyncStoredRows, syncCandidateExpressions, syncCandidateFilterConditions } from './quote-sync-utils.js'
import { quoteSyncDraftPreview } from './quote-sync-preview.js'
import { jsonbParam, parseJsonArray } from '../../shared/json.js'
import { enqueueQuoteApprovedUpdatedNotification } from './quote-approved-updated-notifications.js'
import { enqueueQuoteProductUpdate, insertQuoteSaveRecord } from './quote-save-records.js'
import { castingFeeSuppressedFromRows, ensureCastingFeeRow } from './quote-detail-rows.js'

function detailSetRows(value: unknown) {
  return Array.isArray(value) ? value : []
}

export function readSyncDraftCreationIdempotencyKey(value: string | string[] | undefined) {
  if (value === undefined) return null
  if (Array.isArray(value) || !/^[-A-Za-z0-9._:]{1,200}$/.test(value.trim())) throw new Error('sync_draft_creation_idempotency_key_invalid')
  return value.trim()
}

function normalizeRecordIds(value: unknown) {
  if (!Array.isArray(value) || !value.length || value.length > 100 || !value.every((item) => typeof item === 'string' && Boolean(item.trim()) && item.trim().length <= 200)) return null
  const recordIds = [...new Set(value.map((item) => (item as string).trim()))]
  return recordIds.length ? recordIds : null
}

export function registerQuoteSyncDraftRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get<{ Params: { recordId: string }; Querystring: { page?: string; pageSize?: string; query?: string; columnFilters?: string; sortField?: string; sortDirection?: string; excludedRecordIds?: string } }>('/api/quotes/:recordId/sync-candidates', async (request, reply) => {
    try {
      const session = await getSessionUser(request, config, pool)
      if (!session) return reply.code(401).send({ error: 'unauthenticated' })
      if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
      const scope = await getQuoteScope(pool, session)
      if (!quoteCanSync(scope)) return reply.code(403).send({ error: 'quote_sync_forbidden' })
      const target = await getQuoteByIdOrFeishu(pool, request.params.recordId)
      if (!target || !await quoteBelongsToScope(pool, scope, target)) return reply.code(404).send({ error: 'quote_not_found' })
      if (!await quoteCanWrite(pool, scope, target)) return reply.code(403).send({ error: 'quote_read_only' })
      const { fields } = quoteFieldsOf(target)
      const targetError = quoteSyncTargetError(quoteFieldText(fields.材质), quoteFieldText(fields.款式))
      if (targetError) return reply.code(409).send({ error: targetError })
      const columnFilters = parseSyncCandidateColumnFilters(request.query.columnFilters)
      if (!columnFilters) return reply.code(400).send({ error: 'invalid_column_filters' })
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
      for (const term of parseQuoteSearchTerms(request.query.query)) {
        conditions.push(`LOWER(CONCAT_WS(' ', q.id::text, q.feishu_record_id, ${syncCandidateExpressions.客户}, ${syncCandidateExpressions['记录 ID']}, ${syncCandidateExpressions.业务状态}, ${syncCandidateExpressions.产品描述})) LIKE ${addValue(`%${term}%`)}`)
      }
      const where = conditions.join(' AND ')
      const totalResult = await pool.query<{ total: string }>(`SELECT COUNT(*)::text AS total FROM quotes q WHERE ${where}`, values)
      const listValues = [...values, String(pageSize), String((page - 1) * pageSize)]
      const result = await pool.query(
        `SELECT q.id, q.feishu_record_id, q.status, q.created_at, q.updated_at, q.payload
         FROM quotes q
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

  app.post<{ Body: { recordIds?: string[] } }>('/api/quotes/batch-sync/preview', async (request, reply) => {
    try {
      const session = await getSessionUser(request, config, pool)
      if (!session) return reply.code(401).send({ error: 'unauthenticated' })
      if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
      const recordIds = normalizeRecordIds(request.body?.recordIds)
      if (!recordIds) return reply.code(400).send({ error: 'invalid_batch_quote_selection' })
      const scope = await getQuoteScope(pool, session)
      if (!quoteCanSync(scope)) return reply.code(403).send({ error: 'quote_sync_forbidden' })
      const targets: Array<{ recordId: string; item: string; customer: string; material: string; style: string }> = []
      let material = ''
      let style = ''
      for (const recordId of recordIds) {
        const quote = await getQuoteByIdOrFeishu(pool, recordId)
        if (!quote || !await quoteBelongsToScope(pool, scope, quote)) return reply.code(404).send({ error: 'quote_not_found' })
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

  app.post<{ Params: { recordId: string }; Body: unknown }>('/api/quotes/:recordId/sync-drafts', async (request, reply) => {
    let client: PoolClient | null = null
    let transactionOpen = false
    try {
      const session = await getSessionUser(request, config, pool)
      if (!session) return reply.code(401).send({ error: 'unauthenticated' })
      if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
      let idempotencyKey: string | null
      try {
        idempotencyKey = readSyncDraftCreationIdempotencyKey(request.headers['idempotency-key'])
      } catch {
        return reply.code(400).send({ error: 'sync_draft_creation_idempotency_key_invalid' })
      }
      const body = request.body && typeof request.body === 'object' ? request.body as Record<string, unknown> : {}
      const sourceRecordId = typeof body.sourceRecordId === 'string' ? body.sourceRecordId.trim() : ''
      if (!sourceRecordId) return reply.code(400).send({ error: 'sync_source_required' })
      const scope = await getQuoteScope(pool, session)
      if (!quoteCanSync(scope)) return reply.code(403).send({ error: 'quote_sync_forbidden' })
      client = await pool.connect()
      await client.query('BEGIN')
      transactionOpen = true
      // Quote writers lock the parent row before changing its fields or details.
      await client.query(
        'SELECT id FROM quotes WHERE deleted_at IS NULL AND (id::text = ANY($1::text[]) OR feishu_record_id = ANY($1::text[])) ORDER BY id FOR SHARE',
        [[request.params.recordId, sourceRecordId]],
      )
      const target = await getQuoteByIdOrFeishu(client, request.params.recordId)
      const source = await getQuoteByIdOrFeishu(client, sourceRecordId)
      if (!target || !source || !await quoteBelongsToScope(client, scope, target) || !await quoteBelongsToScope(client, scope, source)) return reply.code(404).send({ error: 'quote_not_found' })
      if (!await quoteCanWrite(client, scope, target)) return reply.code(403).send({ error: 'quote_read_only' })
      const targetFields = quoteFieldsOf(target).fields
      const sourceFields = quoteFieldsOf(source).fields
      const material = quoteFieldText(targetFields.材质)
      const style = quoteFieldText(targetFields.款式)
      const pairError = quoteSyncPairError(material, style, quoteFieldText(sourceFields.材质), quoteFieldText(sourceFields.款式))
      if (pairError) return reply.code(409).send({ error: pairError })
      const sourceRowsResult = await client.query<{ rows: unknown }>('SELECT rows FROM quote_detail_sets WHERE quote_id = $1', [source.id])
      const targetRowsResult = await client.query<{ rows: unknown; casting_fee_suppressed: boolean }>('SELECT rows, casting_fee_suppressed FROM quote_detail_sets WHERE quote_id = $1', [target.id])
      const sourceRows = detailSetRows(sourceRowsResult.rows[0]?.rows)
      const targetRows = detailSetRows(targetRowsResult.rows[0]?.rows)
      const draftId = randomUUID()
      if (idempotencyKey) {
        const transactionClient = client
        await transactionClient.query(
          `INSERT INTO quote_sync_draft_requests (idempotency_key, owner_union_id, target_quote_id, source_quote_id)
           VALUES ($1, $2, $3, $4) ON CONFLICT (idempotency_key) DO NOTHING`,
          [idempotencyKey, session.unionId, target.id, source.id],
        )
        const requestResult = await transactionClient.query<{ owner_union_id: string; target_quote_id: string; source_quote_id: string; draft_id: string | null }>(
          'SELECT owner_union_id, target_quote_id, source_quote_id, draft_id FROM quote_sync_draft_requests WHERE idempotency_key = $1 FOR UPDATE',
          [idempotencyKey],
        )
        const requestRow = requestResult.rows[0]
        if (!requestRow) throw new Error('sync_draft_creation_in_progress')
        if (requestRow.owner_union_id !== session.unionId || requestRow.target_quote_id !== target.id || requestRow.source_quote_id !== source.id) throw new Error('sync_draft_creation_idempotency_key_reused')
        if (requestRow.draft_id) {
          const draftResult = await transactionClient.query<{ source_version: number; material: string; style: string; source_fields: Record<string, unknown>; source_rows: unknown }>(
            'SELECT source_version, material, style, source_fields, source_rows FROM quote_sync_drafts WHERE id = $1',
            [requestRow.draft_id],
          )
          const draft = draftResult.rows[0]
          if (!draft) throw new Error('sync_draft_creation_replay_unavailable')
          await transactionClient.query('COMMIT')
          transactionOpen = false
          transactionClient.release()
          client = null
          return quoteSyncDraftPreview({
            draftId: requestRow.draft_id,
            source,
            sourceFields: draft.source_fields,
            targetFields,
            targetRows,
            sourceRows: draft.source_rows,
            material,
            style,
            scope,
          })
        }
        await transactionClient.query(
          `INSERT INTO quote_sync_drafts (id, target_quote_id, source_quote_id, source_version, material, style, source_fields, source_rows, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [draftId, target.id, source.id, Number(source.version ?? 1), material, style, sourceFields, jsonbParam(sourceRows), session.userId],
        )
        await transactionClient.query('UPDATE quote_sync_draft_requests SET draft_id = $2 WHERE idempotency_key = $1', [idempotencyKey, draftId])
        await transactionClient.query('COMMIT')
        transactionOpen = false
        transactionClient.release()
        client = null
      } else {
        await client.query(
          `INSERT INTO quote_sync_drafts (id, target_quote_id, source_quote_id, source_version, material, style, source_fields, source_rows, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [draftId, target.id, source.id, Number(source.version ?? 1), material, style, sourceFields, jsonbParam(sourceRows), session.userId],
        )
        await client.query('COMMIT')
        transactionOpen = false
      }
      return quoteSyncDraftPreview({
        draftId,
        source,
        sourceFields,
        targetFields,
        targetRows,
        sourceRows,
        material,
        style,
        scope,
      })
    } catch (error) {
      request.log.error({ err: error, quoteId: request.params.recordId }, 'Sync draft creation failed')
      const code = error instanceof Error ? error.message : ''
      if (code === 'sync_draft_creation_idempotency_key_invalid' || code === 'sync_draft_creation_idempotency_key_reused' || code === 'sync_draft_creation_in_progress') return reply.code(409).send({ error: code })
      if (code === 'sync_draft_creation_replay_unavailable') return reply.code(409).send({ error: code })
      return reply.code(503).send({ error: 'sync_draft_create_failed', requestId: request.id })
    } finally {
      if (client && transactionOpen) await client.query('ROLLBACK').catch(() => undefined)
      client?.release()
    }
  })

  app.post<{ Params: { recordId: string }; Body: unknown }>('/api/quotes/:recordId/sync-drafts/apply', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const body = request.body && typeof request.body === 'object' ? request.body as Record<string, unknown> : {}
    const draftId = typeof body.draftId === 'string' ? body.draftId.trim() : ''
    if (!draftId) return reply.code(400).send({ error: 'sync_draft_required' })
    const scope = await getQuoteScope(pool, session)
    if (!quoteCanSync(scope)) return reply.code(403).send({ error: 'quote_sync_forbidden' })
    const target = await getQuoteByIdOrFeishu(pool, request.params.recordId)
    if (!target || !await quoteBelongsToScope(pool, scope, target)) return reply.code(404).send({ error: 'quote_not_found' })
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const draftResult = await client.query<{ source_quote_id: string; source_version: number; material: string; style: string; source_fields: Record<string, unknown>; source_rows: unknown; created_by: string | null; applied_at: string | null; applied_version: number | null; active: boolean }>(
        `SELECT source_quote_id, source_version, material, style, source_fields, source_rows, created_by,
                applied_at, applied_version, expires_at > now() AS active
         FROM quote_sync_drafts WHERE id = $1 AND target_quote_id = $2 FOR UPDATE`,
        [draftId, target.id],
      )
      if (!draftResult.rowCount) throw new Error('sync_draft_not_found')
      if (draftResult.rows[0]!.created_by && draftResult.rows[0]!.created_by !== session.userId && !scope.isSuperAdmin) throw new Error('sync_draft_forbidden')
      const draft = draftResult.rows[0]!
      if (draft.applied_at) {
        if (draft.applied_version === null) throw new Error('sync_draft_already_applied')
        await client.query('COMMIT')
        return { applied: true, draftId, version: Number(draft.applied_version) }
      }
      if (!draft.active) throw new Error('sync_draft_not_found')
      if (!await quoteCanWrite(client, scope, target)) throw new Error('quote_read_only')
      const locked = await client.query<{ payload: unknown; version: number; status: string }>('SELECT payload, version, status FROM quotes WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [target.id])
      if (!locked.rowCount) throw new Error('quote_not_found')
      const currentPayload = parseQuotePayload(locked.rows[0]!.payload)
      const currentFields = { ...currentPayload.fields }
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
      const previousSemiFinishedWeight = String(currentFields.半成品重量 ?? '')
      const castingFeeSuppressed = Boolean(targetRowsResult.rows[0]?.casting_fee_suppressed) && castingFeeSuppressedFromRows(rows)
      const repairedRows = ensureCastingFeeRow(rows, currentFields, currentMaterial, currentStyle, castingFeeSuppressed)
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
      await insertQuoteSaveRecord(client, {
        quoteId: target.id,
        actorId: session.userId,
        action: 'quote.sync.apply',
        version,
        beforeValue: { fields: { ...currentFields, 半成品重量: previousSemiFinishedWeight } },
        afterValue: { sourceQuoteId: draft.source_quote_id, sourceVersion: draft.source_version, version, 半成品重量: currentFields.半成品重量 },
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
      if (code === 'quote_read_only') return reply.code(403).send({ error: code })
      if (code === 'quote_gold_price_required' || code === 'quote_stone_weight_required') return reply.code(400).send({ error: code })
      if (code === 'sync_material_style_mismatch' || code === 'sync_material_not_allowed' || code === 'sync_material_group_mismatch') return reply.code(409).send({ error: code })
      if (code === 'quote_not_found') return reply.code(404).send({ error: code })
      request.log.error({ err: error, quoteId: target.id, draftId }, 'Sync draft apply failed')
      return reply.code(500).send({ error: 'sync_draft_apply_failed', requestId: request.id })
    } finally { client.release() }
  })
}
