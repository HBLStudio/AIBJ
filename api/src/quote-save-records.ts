import crypto from 'node:crypto'
import type { PoolClient } from 'pg'
import { enqueueJob } from './job-enqueue.js'
import { parseQuotePayload, quotePayloadFields } from './quote-payload.js'
import { stampRecognitionStartIfNeeded, syncRecognitionWatch } from './recognition-watch.js'
import { normalizeQuoteImageMetadata } from './quote-store-formatters.js'

type QueryClient = Pick<PoolClient, 'query'>

async function quoteFeishuRecordId(client: QueryClient, quoteId: string) {
  const result = await client.query<{ feishu_record_id: string | null }>(
    `SELECT feishu_record_id FROM quotes WHERE id = $1 AND deleted_at IS NULL`,
    [quoteId],
  )
  const recordId = result.rows[0]?.feishu_record_id
  return recordId && recordId.length > 0 ? recordId : null
}

export async function insertQuoteSaveRecord(
  client: QueryClient,
  input: {
    quoteId: string
    actorId: string | null
    action: string
    version?: number
    beforeValue: unknown
    afterValue: unknown
    saveRecordId?: string
  },
) {
  const saveRecordId = input.saveRecordId ?? crypto.randomUUID()
  const linked = await client.query<{ feishu_record_id: string | null }>(
    `SELECT feishu_record_id FROM quotes WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
    [input.quoteId],
  )
  if (!linked.rowCount) throw new Error('quote_not_found')
  let version = input.version
  if (version == null) {
    const versionResult = await client.query<{ version: string | number }>(
      'SELECT COALESCE(MAX(version), 0) + 1 AS version FROM quote_save_records WHERE quote_id = $1',
      [input.quoteId],
    )
    version = Number(versionResult.rows[0]?.version ?? 1)
  }
  if (!Number.isSafeInteger(version) || version < 1) throw new Error('quote_save_record_version_invalid')
  await client.query(
    `INSERT INTO quote_save_records (id, quote_id, actor_id, action, version, before_value, after_value)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [saveRecordId, input.quoteId, input.actorId, input.action, version, input.beforeValue, input.afterValue],
  )
  return saveRecordId
}

export async function enqueuePendingQuoteSaveRecords(_client: QueryClient, _quoteId: string) {
}

export async function enqueueQuoteProductUpdate(
  client: QueryClient,
  input: { quoteId: string; version: number; idempotencyKey?: string; syncProductImages?: boolean; syncCadImages?: boolean },
) {
  if (!(await quoteFeishuRecordId(client, input.quoteId))) return false
  const idempotencyKey = input.idempotencyKey ?? `feishu.quote.product.update:${input.quoteId}:${input.version}`
  const payload = {
    quoteId: input.quoteId,
    version: input.version,
    ...(input.syncProductImages ? { syncProductImages: true } : {}),
    ...(input.syncCadImages ? { syncCadImages: true } : {}),
  }
  const outbox = await client.query<{ id: string }>(
    `INSERT INTO outbox_messages (topic, aggregate_type, aggregate_id, payload, idempotency_key)
     VALUES ('feishu.quote.product.update', 'quote', $1, $2, $3)
     ON CONFLICT (idempotency_key) WHERE (idempotency_key IS NOT NULL) DO UPDATE SET payload = EXCLUDED.payload
     RETURNING id`,
    [input.quoteId, payload, idempotencyKey],
  )
  await enqueueJob(client, 'feishu.quote.product.update', {
    ...payload,
    outboxId: outbox.rows[0]?.id,
  })
  return true
}

export async function enqueueQuoteStatusUpdate(
  client: QueryClient,
  input: { quoteId: string; outboxId: string; auditId?: string },
) {
  if (!(await quoteFeishuRecordId(client, input.quoteId))) return false
  await enqueueJob(client, 'feishu.quote.status.update', {
    quoteId: input.quoteId,
    outboxId: input.outboxId,
    auditId: input.auditId,
  })
  return true
}

export async function enqueueQuoteCommentArchive(
  _client: QueryClient,
  _quoteId: string,
  _commentId: string,
  _revision?: string,
) {
  return false
}

async function enqueuePendingOutboxJobs(
  client: QueryClient,
  quoteId: string,
  topic: string,
  jobType: string,
) {
  const rows = await client.query<{ id: string; payload: unknown }>(
    `SELECT id, payload FROM outbox_messages
      WHERE aggregate_id = $1 AND topic = $2 AND status IN ('pending', 'retrying')
      ORDER BY created_at ASC, id ASC`,
    [quoteId, topic],
  )
  for (const row of rows.rows) {
    const payload = row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload)
      ? row.payload as Record<string, unknown>
      : {}
    await enqueueJob(client, jobType, { ...payload, quoteId, outboxId: row.id })
  }
}

export async function completeQuoteCreateOutbox(client: QueryClient, quoteId: string, outboxId?: string) {
  if (outboxId) {
    await client.query(
      `UPDATE outbox_messages
         SET status = 'completed', last_error = NULL, processed_at = now()
       WHERE id = $1 AND topic = 'feishu.quote.create' AND status IN ('pending', 'retrying', 'running')`,
      [outboxId],
    )
    return
  }
  await client.query(
    `UPDATE outbox_messages
       SET status = 'completed', last_error = NULL, processed_at = now()
     WHERE aggregate_id = $1 AND topic = 'feishu.quote.create' AND status IN ('pending', 'retrying', 'running')`,
    [quoteId],
  )
}

function mergeImageTokens(
  currentImages: Array<Record<string, unknown>>,
  originalImages: Array<Record<string, unknown>>,
  fileTokens: string[],
) {
  const tokens = new Map<string, string>()
  originalImages.forEach((image, index) => {
    const assetId = typeof image.asset_id === 'string' ? image.asset_id : ''
    const token = fileTokens[index]
    if (assetId && token) tokens.set(assetId, token)
  })
  const source = currentImages.length > 0 ? currentImages : originalImages
  return source.map((image) => {
    const assetId = typeof image.asset_id === 'string' ? image.asset_id : ''
    const existing = typeof image.file_token === 'string' ? image.file_token : ''
    const token = existing || (assetId ? tokens.get(assetId) : undefined)
    return token ? { ...image, file_token: token } : image
  })
}

export async function attachQuoteCreateFollowup(
  client: QueryClient,
  input: { quoteId: string; recordId: string; payload: unknown; now?: Date },
) {
  const state = await client.query<{ status: string; sync_status: string; version: number | string; deleted_at: Date | string | null }>(
    `SELECT status, sync_status, version, deleted_at FROM quotes WHERE id = $1`,
    [input.quoteId],
  )
  const quote = state.rows[0]
  if (!quote) return { recognitionClockStarted: false, deleted: false }
  if (quote.deleted_at) return { recognitionClockStarted: false, deleted: true }

  const payload = parseQuotePayload(input.payload)
  const stamp = stampRecognitionStartIfNeeded(payload.fields, input.now)
  if (stamp.changed) {
    await client.query(
      `UPDATE quotes SET payload = $2 WHERE id = $1 AND deleted_at IS NULL`,
      [input.quoteId, payload],
    )
  }
  if (quote?.sync_status === 'pending') {
    await enqueueQuoteProductUpdate(client, {
      quoteId: input.quoteId,
      version: Number(quote.version ?? 1),
    })
  }
  await enqueuePendingOutboxJobs(client, input.quoteId, 'quote.status.changed', 'feishu.quote.status.update')
  await syncRecognitionWatch(client, {
    quoteId: input.quoteId,
    recordId: input.recordId,
    fields: payload.fields,
  })
  return { recognitionClockStarted: stamp.changed, deleted: false }
}

export async function bindCreatedQuoteRecord(
  client: QueryClient,
  input: {
    quoteId: string
    recordId: string
    appToken: string
    tableId: string
    outboxId?: string
    originalVersion: number
    originalImages: Array<Record<string, unknown>>
    fileTokens: string[]
    now?: Date
  },
) {
  const latest = await client.query<{
    payload: unknown
    version: number | string
    status: string
    sync_status: string
    deleted_at: Date | string | null
  }>(
    `SELECT payload, version, status, sync_status, deleted_at FROM quotes WHERE id = $1 FOR UPDATE`,
    [input.quoteId],
  )
  if (!latest.rowCount) throw new Error('quote_not_found')
  const current = latest.rows[0]!
  const currentPayload = parseQuotePayload(current.payload)
  const currentFields = quotePayloadFields(currentPayload)
  const nextImages = mergeImageTokens(
    normalizeQuoteImageMetadata(currentFields.产品图片),
    input.originalImages,
    input.fileTokens,
  )
  const currentVersion = Number(current.version ?? 1)
  const nextVersion = Math.max(currentVersion, input.originalVersion + 1)
  const payload = {
    ...currentPayload,
    source: { app_token: input.appToken, table_id: input.tableId, record_id: input.recordId },
    fields: {
      ...currentFields,
      产品图片: nextImages,
      报价ID: input.recordId,
      本地版本: nextVersion,
    },
  }
  const editedDuringCreate = currentVersion > input.originalVersion || current.sync_status === 'pending'
  const deleted = Boolean(current.deleted_at)
  await client.query(
    `UPDATE quotes
        SET feishu_record_id = $2, payload = $3, sync_status = $5, version = $4
      WHERE id = $1`,
    [input.quoteId, input.recordId, payload, nextVersion, deleted || !editedDuringCreate ? 'synced' : 'pending'],
  )
  await client.query(
    `INSERT INTO feishu_record_links (entity_type, entity_id, app_token, table_id, record_id)
     VALUES ('quote', $1, $2, $3, $4)
     ON CONFLICT (entity_type, entity_id) DO UPDATE
     SET app_token = EXCLUDED.app_token, table_id = EXCLUDED.table_id, record_id = EXCLUDED.record_id, last_sync_error = NULL, updated_at = now()`,
    [input.quoteId, input.appToken, input.tableId, input.recordId],
  )
  // The creator completes its outbox only after remote finalization succeeds.
  if (deleted) return { deleted: true, recognitionClockStarted: false, payload, fieldWritePending: false }
  const followup = await attachQuoteCreateFollowup(client, {
    quoteId: input.quoteId,
    recordId: input.recordId,
    payload,
    now: input.now,
  })
  return {
    deleted: false,
    recognitionClockStarted: followup.recognitionClockStarted,
    payload,
    fieldWritePending: editedDuringCreate,
  }
}
