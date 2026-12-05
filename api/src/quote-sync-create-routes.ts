import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { Pool, PoolClient } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { jsonbParam } from '../../shared/json.js'
import { getSessionUser } from './feishu-auth.js'
import { getQuoteScope, quoteBelongsToScope, quoteCanSync, quoteCanWrite, quoteWorkflowScope } from './quote-access.js'
import { getQuoteByIdOrFeishu } from './quote-store.js'
import { mergeQuoteSyncStoredRows, quoteFieldText, quoteFieldsOf, quoteSyncPairError } from './quote-sync-utils.js'
import { quoteSyncDraftPreview } from './quote-sync-preview.js'
import { loadQuoteSyncLaborSource } from './quote-sync-labor-source.js'
import { testRecordScopeError } from './test-record-scope.js'
import { assertQuoteSyncSnapshotRange, quoteRecordRangeError, quoteSyncSourceSnapshot } from './quote-test-record-scope.js'

function detailSetRows(value: unknown) {
  return Array.isArray(value) ? value : []
}

export function readSyncDraftCreationIdempotencyKey(value: string | string[] | undefined) {
  if (value === undefined) return null
  if (Array.isArray(value) || !/^[-A-Za-z0-9._:]{1,200}$/.test(value.trim())) throw new Error('sync_draft_creation_idempotency_key_invalid')
  return value.trim()
}

export function registerQuoteSyncCreateRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.post<{ Params: { recordId: string }; Querystring: { scope?: string }; Body: unknown }>('/api/quotes/:recordId/sync-drafts', async (request, reply) => {
    let client: PoolClient | null = null
    let transactionOpen = false
    try {
      const session = await getSessionUser(request, config, pool)
      if (!session) return reply.code(401).send({ error: 'unauthenticated' })
      if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
      const scopeError = testRecordScopeError(request.query.scope, session.unionId)
      if (scopeError) return reply.code(scopeError.statusCode).send({ error: scopeError.error })
      let idempotencyKey: string | null
      try {
        idempotencyKey = readSyncDraftCreationIdempotencyKey(request.headers['idempotency-key'])
      } catch {
        return reply.code(400).send({ error: 'sync_draft_creation_idempotency_key_invalid' })
      }
      const body = request.body && typeof request.body === 'object' ? request.body as Record<string, unknown> : {}
      const sourceRecordId = typeof body.sourceRecordId === 'string' ? body.sourceRecordId.trim() : ''
      if (body.sourceType !== undefined && body.sourceType !== 'quote' && body.sourceType !== 'labor') return reply.code(400).send({ error: 'sync_source_type_invalid' })
      const sourceType = body.sourceType === 'labor' ? 'labor' : 'quote'
      if (!sourceRecordId || sourceRecordId.length > 200) return reply.code(400).send({ error: 'sync_source_required' })
      const scope = quoteWorkflowScope(await getQuoteScope(pool, session))
      if (!quoteCanSync(scope)) return reply.code(403).send({ error: 'quote_sync_forbidden' })
      client = await pool.connect()
      await client.query('BEGIN')
      transactionOpen = true
      // Quote writers lock the parent row before changing its fields or details.
      await client.query(
        'SELECT id FROM quotes WHERE deleted_at IS NULL AND (id::text = ANY($1::text[]) OR feishu_record_id = ANY($1::text[])) ORDER BY id FOR SHARE',
        [[request.params.recordId, ...(sourceType === 'quote' ? [sourceRecordId] : [])]],
      )
      const target = await getQuoteByIdOrFeishu(client, request.params.recordId)
      if (!target || !await quoteBelongsToScope(client, scope, target)) return reply.code(404).send({ error: 'quote_not_found' })
      const targetRangeError = quoteRecordRangeError(request.query.scope, session.unionId, target)
      if (targetRangeError) return reply.code(targetRangeError.statusCode).send({ error: targetRangeError.error })
      if (!await quoteCanWrite(client, scope, target)) return reply.code(403).send({ error: 'quote_read_only' })
      const labor = sourceType === 'labor' ? await loadQuoteSyncLaborSource(client, sourceRecordId, { unionId: session.unionId, scope: request.query.scope }) : null
      const source = sourceType === 'labor' ? labor : await getQuoteByIdOrFeishu(client, sourceRecordId)
      if (!source || (sourceType === 'quote' && !await quoteBelongsToScope(client, scope, source))) return reply.code(404).send({ error: 'quote_not_found' })
      const sourceRangeError = quoteRecordRangeError(request.query.scope, session.unionId, source)
      if (sourceRangeError) return reply.code(sourceRangeError.statusCode).send({ error: sourceRangeError.error })
      const targetFields = quoteFieldsOf(target).fields
      const sourceFields = labor?.fields ?? quoteFieldsOf(source).fields
      const sourceSnapshot = quoteSyncSourceSnapshot(sourceFields, request.query.scope, source)
      const sourceQuoteId = sourceType === 'quote' ? source.id : null
      const sourceLaborId = labor?.id ?? null
      const material = quoteFieldText(targetFields.材质)
      const style = quoteFieldText(targetFields.款式)
      const pairError = quoteSyncPairError(material, style, quoteFieldText(sourceFields.材质), quoteFieldText(sourceFields.款式))
      if (!labor && pairError) return reply.code(409).send({ error: pairError })
      const sourceRowsResult = labor ? null : await client.query<{ rows: unknown }>('SELECT rows FROM quote_detail_sets WHERE quote_id = $1', [source.id])
      const targetRowsResult = await client.query<{ rows: unknown; casting_fee_suppressed: boolean }>('SELECT rows, casting_fee_suppressed FROM quote_detail_sets WHERE quote_id = $1', [target.id])
      const sourceRows = labor?.rows ?? detailSetRows(sourceRowsResult?.rows[0]?.rows)
      const targetRows = detailSetRows(targetRowsResult.rows[0]?.rows)
      const validateNewLaborSource = () => {
        if (!labor) return
        if (pairError) throw new Error(pairError)
        // A source with only kept/invalid groups must not erase target details.
        if (!mergeQuoteSyncStoredRows([], sourceRows, material, style, quoteFieldText(sourceFields.材质)).length) throw new Error('sync_source_details_empty')
      }
      const draftId = randomUUID()
      if (idempotencyKey) {
        const transactionClient = client
        await transactionClient.query(
          `INSERT INTO quote_sync_draft_requests (idempotency_key, owner_union_id, target_quote_id, source_quote_id, source_labor_id)
           VALUES ($1, $2, $3, $4, $5) ON CONFLICT (idempotency_key) DO NOTHING`,
          [idempotencyKey, session.unionId, target.id, sourceQuoteId, sourceLaborId],
        )
        const requestResult = await transactionClient.query<{ owner_union_id: string; target_quote_id: string; source_quote_id: string | null; source_labor_id: string | null; draft_id: string | null }>(
          'SELECT owner_union_id, target_quote_id, source_quote_id, source_labor_id, draft_id FROM quote_sync_draft_requests WHERE idempotency_key = $1 FOR UPDATE',
          [idempotencyKey],
        )
        const requestRow = requestResult.rows[0]
        if (!requestRow) throw new Error('sync_draft_creation_in_progress')
        if (requestRow.owner_union_id !== session.unionId || requestRow.target_quote_id !== target.id || requestRow.source_quote_id !== sourceQuoteId || (requestRow.source_labor_id ?? null) !== sourceLaborId) throw new Error('sync_draft_creation_idempotency_key_reused')
        if (requestRow.draft_id) {
          const draftResult = await transactionClient.query<{ source_version: number; material: string; style: string; source_fields: Record<string, unknown>; source_rows: unknown }>(
            'SELECT source_version, material, style, source_fields, source_rows FROM quote_sync_drafts WHERE id = $1',
            [requestRow.draft_id],
          )
          const draft = draftResult.rows[0]
          if (!draft) throw new Error('sync_draft_creation_replay_unavailable')
          assertQuoteSyncSnapshotRange(draft.source_fields, request.query.scope, source)
          await transactionClient.query('COMMIT')
          transactionOpen = false
          transactionClient.release()
          client = null
          return quoteSyncDraftPreview({
            draftId: requestRow.draft_id,
            source,
            sourceType,
            sourceFields: draft.source_fields,
            targetFields,
            targetRows,
            sourceRows: draft.source_rows,
            material,
            style,
            scope,
          })
        }
        validateNewLaborSource()
        await transactionClient.query(
          `INSERT INTO quote_sync_drafts (id, target_quote_id, source_quote_id, source_version, material, style, source_fields, source_rows, created_by, source_labor_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [draftId, target.id, sourceQuoteId, Number(source.version ?? 1), material, style, sourceSnapshot, jsonbParam(sourceRows), session.userId, sourceLaborId],
        )
        await transactionClient.query('UPDATE quote_sync_draft_requests SET draft_id = $2 WHERE idempotency_key = $1', [idempotencyKey, draftId])
        await transactionClient.query('COMMIT')
        transactionOpen = false
        transactionClient.release()
        client = null
      } else {
        validateNewLaborSource()
        await client.query(
          `INSERT INTO quote_sync_drafts (id, target_quote_id, source_quote_id, source_version, material, style, source_fields, source_rows, created_by, source_labor_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [draftId, target.id, sourceQuoteId, Number(source.version ?? 1), material, style, sourceSnapshot, jsonbParam(sourceRows), session.userId, sourceLaborId],
        )
        await client.query('COMMIT')
        transactionOpen = false
      }
      return quoteSyncDraftPreview({
        draftId,
        source,
        sourceType,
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
      if (code === 'sync_source_details_empty') return reply.code(409).send({ error: code })
      if (code === 'sync_record_scope_mismatch') return reply.code(409).send({ error: code })
      if (code === 'sync_material_style_mismatch' || code === 'sync_material_not_allowed' || code === 'sync_material_group_mismatch') return reply.code(409).send({ error: code })
      if (code === 'sync_draft_creation_idempotency_key_invalid' || code === 'sync_draft_creation_idempotency_key_reused' || code === 'sync_draft_creation_in_progress') return reply.code(409).send({ error: code })
      if (code === 'sync_draft_creation_replay_unavailable') return reply.code(409).send({ error: code })
      return reply.code(503).send({ error: 'sync_draft_create_failed', requestId: request.id })
    } finally {
      if (client && transactionOpen) await client.query('ROLLBACK').catch(() => undefined)
      client?.release()
    }
  })

}
