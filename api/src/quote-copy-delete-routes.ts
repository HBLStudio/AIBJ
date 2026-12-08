import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { getSessionUser } from './feishu-auth.js'
import { getQuoteByIdOrFeishu, quoteRowFromDb } from './quote-store.js'
import { getQuoteScope, quoteBelongsToScope, quoteCanCopy, quoteCanDelete } from './quote-access.js'
import { isSilverMaterial } from '../../shared/quote-calculation.js'
import { stripLegacyQuoteFields } from '../../shared/legacy-quote.js'
import { quotePayloadFields } from './quote-payload.js'
import { getActiveSilverPrice } from './quote-pricing-resolution.js'
import { enqueueJob } from './job-enqueue.js'
import { insertQuoteSaveRecord } from './quote-save-records.js'
import { cancelRecognitionTimeout } from './recognition-watch.js'
import { canAccessTestRecord, testRecordAccessibleSql } from './test-record-scope.js'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'

function ids(value: unknown) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100) return null
  const result = value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim())
  return result.length === value.length ? [...new Set(result)] : null
}

async function loadAuthorizedQuote(pool: Pool, scope: Awaited<ReturnType<typeof getQuoteScope>>, recordId: string, mode: 'copy' | 'delete') {
  const quote = await getQuoteByIdOrFeishu(pool, recordId)
  if (!quote || !await quoteBelongsToScope(pool, scope, quote)) return null
  const allowed = mode === 'copy' ? quoteCanCopy(scope, quote) : quoteCanDelete(scope, quote)
  return allowed ? quote : null
}

type QuoteSource = NonNullable<Awaited<ReturnType<typeof getQuoteByIdOrFeishu>>>

export function readQuoteCopyIdempotencyKey(value: string | string[] | undefined) {
  if (value === undefined) return null
  if (Array.isArray(value) || !/^[-A-Za-z0-9._:]{1,200}$/.test(value.trim())) throw new Error('quote_copy_idempotency_key_invalid')
  return value.trim()
}

function copyBatchKey(batchKey: string, sourceQuoteId: string) {
  return createHash('sha256').update(`${batchKey}:${sourceQuoteId}`).digest('hex')
}

async function loadCopyReplay(pool: Pool, idempotencyKey: string, unionId: string, recordId: string) {
  const result = await pool.query<{ source_quote_id: string; source_feishu_record_id: string | null; copied_quote_id: string | null }>(
    `SELECT r.source_quote_id, q.feishu_record_id AS source_feishu_record_id, r.copied_quote_id
     FROM quote_copy_requests r JOIN quotes q ON q.id = r.source_quote_id
     WHERE r.idempotency_key = $1 AND r.owner_union_id = $2`,
    [idempotencyKey, unionId],
  )
  const row = result.rows[0]
  if (!row) return null
  if (row.source_quote_id !== recordId && row.source_feishu_record_id !== recordId) throw new Error('quote_copy_idempotency_key_reused')
  return row.copied_quote_id
}

async function loadQuoteIdentity(pool: Pool, recordId: string) {
  const result = await pool.query<{ id: string; feishu_record_id: string | null }>(
    `SELECT id, feishu_record_id FROM quotes WHERE id::text = $1 OR feishu_record_id = $1 LIMIT 1`,
    [recordId],
  )
  return result.rows[0] ?? null
}

async function copyQuoteProductImages(
  client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }> },
  dataDir: string,
  quoteId: string,
  images: unknown,
) {
  if (!Array.isArray(images)) return undefined
  const next: unknown[] = []
  for (const item of images) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const record = item as Record<string, unknown>
    const assetId = typeof record.asset_id === 'string' ? record.asset_id : ''
    if (!assetId) {
      next.push(record)
      continue
    }
    const asset = await client.query(
      'SELECT storage_path, original_name, content_type, byte_size, sha256 FROM file_assets WHERE id = $1 AND deleted_at IS NULL',
      [assetId],
    )
    const row = asset.rows[0] as { storage_path: string; original_name: string; content_type: string | null; byte_size: number; sha256: string } | undefined
    if (!row) continue
    const newAssetId = randomUUID()
    const safeName = (row.original_name || 'image.bin').replace(/[^\w.-]+/g, '_')
    const storagePath = path.posix.join('quote-assets', quoteId, `${newAssetId}-${safeName}`)
    try {
      const dest = path.resolve(dataDir, storagePath)
      await fs.mkdir(path.dirname(dest), { recursive: true })
      await fs.copyFile(path.resolve(dataDir, row.storage_path), dest)
    } catch {
      continue
    }
    await client.query(
      `INSERT INTO file_assets (id, storage_path, original_name, content_type, byte_size, sha256, access_scope)
       VALUES ($1, $2, $3, $4, $5, $6, 'quote')`,
      [newAssetId, storagePath, row.original_name, row.content_type, row.byte_size, row.sha256],
    )
    next.push({ ...record, asset_id: newAssetId })
  }
  return next
}

async function copyQuote(pool: Pool, source: QuoteSource, session: { userId: string | null; unionId: string; name: string }, config: AppConfig, request: FastifyRequest, idempotencyKey?: string | null) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    let copiedQuoteId: string | null = null
    if (idempotencyKey) {
      await client.query(
        `INSERT INTO quote_copy_requests (idempotency_key, source_quote_id, owner_union_id)
         VALUES ($1, $2, $3) ON CONFLICT (idempotency_key) DO NOTHING`,
        [idempotencyKey, source.id, session.unionId],
      )
      const requestResult = await client.query<{ source_quote_id: string; owner_union_id: string; copied_quote_id: string | null }>(
        'SELECT source_quote_id, owner_union_id, copied_quote_id FROM quote_copy_requests WHERE idempotency_key = $1 FOR UPDATE',
        [idempotencyKey],
      )
      const requestRow = requestResult.rows[0]
      if (!requestRow) throw new Error('quote_copy_idempotency_in_progress')
      if (requestRow.source_quote_id !== source.id || requestRow.owner_union_id !== session.unionId) throw new Error('quote_copy_idempotency_key_reused')
      if (requestRow.copied_quote_id) {
        copiedQuoteId = requestRow.copied_quote_id
      }
    }
    // Use the locked payload so a newly marked source cannot escape isolation.
    const liveSource = await client.query<{ id: string; payload: QuoteSource['payload']; status: string; owner_id: string | null }>('SELECT id, payload, status, owner_id FROM quotes WHERE id = $1 AND deleted_at IS NULL FOR SHARE', [source.id])
    const currentSource = liveSource.rows[0]
    if (!currentSource || !canAccessTestRecord(currentSource, session.unionId)) throw new Error('quote_copy_source_unavailable')
    const currentSession = await getSessionUser(request, config, client)
    if (!currentSession || currentSession.userId !== session.userId
      || !quoteCanCopy(await getQuoteScope(client, currentSession), currentSource)) {
      throw new Error('quote_copy_forbidden')
    }
    session = currentSession
    if (copiedQuoteId) {
      await client.query('COMMIT')
      return copiedQuoteId
    }
    const quoteId = randomUUID()
    const sourcePayload = currentSource.payload && typeof currentSource.payload === 'object' ? structuredClone(currentSource.payload) : { fields: {} }
    const fields = quotePayloadFields(sourcePayload)
    delete (sourcePayload as { source?: unknown }).source
    const originalFields = sourcePayload.fields && typeof sourcePayload.fields === 'object' && !Array.isArray(sourcePayload.fields) ? sourcePayload.fields : {}
    const copiedImages = await copyQuoteProductImages(client, config.BUSINESS_DATA_DIR, quoteId, originalFields.产品图片)
    sourcePayload.fields = {
      ...originalFields,
      报价ID: undefined,
      本地版本: 1,
      业务员: [{ id: session.unionId, name: session.name, id_type: 'union_id' }],
      业务状态: '业务确认',
      触发识别: false,
    }
    delete sourcePayload.fields.报价ID
    delete sourcePayload.fields.报价员
    delete sourcePayload.fields.退回标记
    delete sourcePayload.fields.识别状态
    delete sourcePayload.fields.识别开始时间
    delete sourcePayload.fields.识别完成时间
    stripLegacyQuoteFields(sourcePayload.fields)
    if (sourcePayload.fields.银价来源 !== 'manual' && isSilverMaterial(String(sourcePayload.fields.材质 ?? ''))) {
      const activeSilver = await getActiveSilverPrice(client)
      if (activeSilver?.price) sourcePayload.fields.银价 = activeSilver.price
      else delete sourcePayload.fields.银价
    }
    if (copiedImages) sourcePayload.fields.产品图片 = copiedImages
    const result = await client.query<{ id: string }>(
      `INSERT INTO quotes (id, owner_id, status, payload, sync_status, final_amount)
       VALUES ($1, $2, 'business_confirmation', $3, 'pending', NULL) RETURNING id`,
      [quoteId, session.userId, sourcePayload],
    )
    const insertedId = result.rows[0]?.id ?? quoteId
    await client.query('SELECT place_quote_after($1::uuid, $2::uuid)', [insertedId, source.id])
    if (idempotencyKey) await client.query('UPDATE quote_copy_requests SET copied_quote_id = $2 WHERE idempotency_key = $1', [idempotencyKey, insertedId])
    await client.query('INSERT INTO quote_snapshots (quote_id, version, payload, created_by) VALUES ($1, 1, $2, $3)', [insertedId, sourcePayload, session.userId])
    await client.query(
      `INSERT INTO quote_detail_sets (quote_id, rows, casting_fee_suppressed) SELECT $1, rows, casting_fee_suppressed FROM quote_detail_sets WHERE quote_id = $2 ON CONFLICT (quote_id) DO NOTHING`,
      [insertedId, source.id],
    )
    await client.query(
      `INSERT INTO quote_reference_selections (quote_id, reference_id, source_version, matched_conditions, snapshot)
       SELECT $1, reference_id, source_version, matched_conditions, snapshot FROM quote_reference_selections WHERE quote_id = $2`,
      [insertedId, source.id],
    )
    await client.query(
      `INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, before_value, after_value, source)
       VALUES (gen_random_uuid(), $1, 'quote.copy', 'quote', $2, $3, jsonb_build_object('sourceQuoteId', $4::text, 'sourceFeishuRecordId', $5::text), 'web')`,
      [session.userId, insertedId, { sourceQuoteId: source.id, sourceFeishuRecordId: source.feishu_record_id, status: source.status, fields: { 产品描述: fields.产品描述, 材质: fields.材质, 款式: fields.款式, 客户名称: fields.客户名称 } }, source.id, source.feishu_record_id],
    )
    const outbox = await client.query<{ id: string }>(
      `INSERT INTO outbox_messages (topic, aggregate_type, aggregate_id, payload, idempotency_key)
       VALUES ('feishu.quote.create', 'quote', $1, $2, $3) RETURNING id`,
      [insertedId, { quoteId: insertedId }, `feishu.quote.create:${insertedId}`],
    )
    await enqueueJob(client, 'feishu.quote.create', { quoteId: insertedId, outboxId: outbox.rows[0]?.id })
    await insertQuoteSaveRecord(client, {
      quoteId: insertedId,
      actorId: session.userId,
      action: 'quote.copy.save',
      version: 1,
      beforeValue: {},
      afterValue: { sourceQuoteId: source.id, sourceFeishuRecordId: source.feishu_record_id },
    })
    await client.query('SELECT pg_notify($1, $2)', ['aibj_quote_updated', JSON.stringify({
      recordId: insertedId, localId: insertedId, tableId: config.FEISHU_QUOTE_TABLE_ID ?? '', action: 'created',
    })])
    await client.query('COMMIT')
    return insertedId
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally { client.release() }
}

export async function registerQuoteCopyDeleteRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.post<{ Params: { recordId: string } }>('/api/quotes/:recordId/copy', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const scope = await getQuoteScope(pool, session)
    let idempotencyKey: string | null
    try { idempotencyKey = readQuoteCopyIdempotencyKey(request.headers['idempotency-key']) } catch { return reply.code(400).send({ error: 'quote_copy_idempotency_key_invalid' }) }
    let source: QuoteSource | null = null
    try {
      if (idempotencyKey) {
        const replayId = await loadCopyReplay(pool, idempotencyKey, session.unionId, request.params.recordId)
        if (replayId) {
          const replay = await getQuoteByIdOrFeishu(pool, replayId)
          const currentSession = await getSessionUser(request, config, pool)
          if (!currentSession || currentSession.userId !== session.userId) return reply.code(401).send({ error: 'unauthenticated' })
          if (!replay || !await quoteBelongsToScope(pool, await getQuoteScope(pool, currentSession), replay)) return reply.code(409).send({ error: 'quote_copy_replay_unavailable' })
          return { quote: quoteRowFromDb(replay) }
        }
      }
      source = await loadAuthorizedQuote(pool, scope, request.params.recordId, 'copy')
      if (!source) return reply.code(404).send({ error: 'quote_copy_forbidden' })
      const copied = await getQuoteByIdOrFeishu(pool, await copyQuote(pool, source, session, config, request, idempotencyKey))
      if (!copied || !await quoteBelongsToScope(pool, scope, copied)) return reply.code(409).send({ error: 'quote_copy_replay_unavailable' })
      return { quote: quoteRowFromDb(copied) }
    }
    catch (error) {
      const code = error instanceof Error ? error.message : ''
      if (code === 'quote_copy_forbidden') return reply.code(403).send({ error: code })
      if (code === 'quote_copy_source_unavailable') return reply.code(404).send({ error: 'quote_copy_forbidden' })
      if (code === 'quote_copy_idempotency_key_reused' || code === 'quote_copy_idempotency_in_progress') return reply.code(409).send({ error: code })
      request.log.error({ err: error }, 'Quote copy failed'); return reply.code(500).send({ error: 'quote_copy_failed' })
    }
  })

  app.delete<{ Params: { recordId: string } }>('/api/quotes/:recordId', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const scope = await getQuoteScope(pool, session)
    const quote = await loadAuthorizedQuote(pool, scope, request.params.recordId, 'delete')
    if (!quote) return reply.code(404).send({ error: 'quote_not_found' })
    const client = await pool.connect()
    let deleted = false
    try {
      await client.query('BEGIN')
      const locked = await client.query('SELECT id, owner_id, status, payload FROM quotes WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [quote.id])
      const currentSession = await getSessionUser(request, config, client)
      const currentScope = currentSession ? await getQuoteScope(client, currentSession) : null
      if (!currentSession || currentSession.userId !== session.userId || !currentScope || !locked.rows[0] || !quoteCanDelete(currentScope, locked.rows[0])) {
        await client.query('ROLLBACK')
        return reply.code(403).send({ error: 'quote_delete_forbidden' })
      }
      const result = await client.query(`UPDATE quotes SET deleted_at = now(), sync_status = 'pending' WHERE id = $1 AND status IN ('business_confirmation', 'returned') AND deleted_at IS NULL AND ${testRecordAccessibleSql('quotes', session.unionId)}`, [quote.id])
      deleted = Boolean(result.rowCount)
      if (deleted) {
        await cancelRecognitionTimeout(client, quote.id)
        const outbox = await client.query<{ id: string }>(`INSERT INTO outbox_messages (topic, aggregate_type, aggregate_id, payload, idempotency_key) VALUES ('feishu.quote.delete', 'quote', $1, $2, $3) RETURNING id`, [quote.id, { quoteId: quote.id, recordId: quote.feishu_record_id }, `feishu.quote.delete:${quote.id}`])
        await enqueueJob(client, 'feishu.quote.delete', { quoteId: quote.id, recordId: quote.feishu_record_id, outboxId: outbox.rows[0]?.id })
      }
      if (deleted) {
        await client.query('SELECT pg_notify($1, $2)', ['aibj_quote_updated', JSON.stringify({
          recordId: quote.feishu_record_id ?? quote.id,
          localId: quote.id,
          tableId: config.FEISHU_QUOTE_TABLE_ID ?? '',
          action: 'deleted',
        })])
      }
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      request.log.error({ err: error, quoteId: quote.id }, 'Quote deletion failed')
      return reply.code(500).send({ error: 'quote_delete_failed' })
    } finally { client.release() }
    if (!deleted) return reply.code(409).send({ error: 'quote_delete_conflict' })
    return { deleted: true, recordId: request.params.recordId }
  })

  app.post<{ Body: { recordIds?: unknown } }>('/api/quotes/batch-delete/preview', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const recordIds = ids(request.body?.recordIds)
    if (!recordIds) return reply.code(400).send({ error: 'invalid_record_ids' })
    const scope = await getQuoteScope(pool, session)
    const eligible: string[] = []
    for (const recordId of recordIds) if (await loadAuthorizedQuote(pool, scope, recordId, 'delete')) eligible.push(recordId)
    return { eligible, excludedCount: recordIds.length - eligible.length }
  })

  app.post<{ Body: { recordIds?: unknown } }>('/api/quotes/batch-copy', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const recordIds = ids(request.body?.recordIds)
    if (!recordIds) return reply.code(400).send({ error: 'invalid_record_ids' })
    const scope = await getQuoteScope(pool, session)
    let batchIdempotencyKey: string | null
    try { batchIdempotencyKey = readQuoteCopyIdempotencyKey(request.headers['idempotency-key']) } catch { return reply.code(400).send({ error: 'quote_copy_idempotency_key_invalid' }) }
    const copied: string[] = [], failed: string[] = []
    for (const recordId of recordIds) {
      if (batchIdempotencyKey) {
        try {
          const sourceIdentity = await loadQuoteIdentity(pool, recordId)
          const replayId = sourceIdentity ? await loadCopyReplay(pool, copyBatchKey(batchIdempotencyKey, sourceIdentity.id), session.unionId, recordId) : null
          if (replayId) {
            const replay = await getQuoteByIdOrFeishu(pool, replayId)
            if (replay && await quoteBelongsToScope(pool, scope, replay)) copied.push(replayId)
            else failed.push(recordId)
            continue
          }
        } catch { failed.push(recordId); continue }
      }
      const source = await loadAuthorizedQuote(pool, scope, recordId, 'copy')
      if (!source) { failed.push(recordId); continue }
      try {
        const copiedId = await copyQuote(pool, source, session, config, request, batchIdempotencyKey ? copyBatchKey(batchIdempotencyKey, source.id) : null)
        const copy = await getQuoteByIdOrFeishu(pool, copiedId)
        if (copy && await quoteBelongsToScope(pool, scope, copy)) copied.push(copiedId)
        else failed.push(recordId)
      } catch { failed.push(recordId) }
    }
    return { copied, failed }
  })
}
