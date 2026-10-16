import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { getQuoteRecord } from './feishu-base.js'
import { enqueueJob } from './job-enqueue.js'
import { asIso, text } from './quote-store-formatters.js'
import { quotePayloadFields } from './quote-payload.js'
import { recordSimilarAlert } from './alert-aggregate.js'
import { applyQuoteRecordFromFeishu } from './quote-store-inbound-sync.js'

export const RECOGNITION_TIMEOUT_MS = 5 * 60 * 1000

type JobWriter = { query: (sql: string, params?: unknown[]) => Promise<unknown> }

export function recognitionStartedAtKey(value: unknown) {
  return asIso(value)
}

export function stampRecognitionStartIfNeeded(fields: Record<string, unknown>, now = new Date()) {
  if (text(fields.识别状态) !== '识别中') {
    return { changed: false, startedAt: recognitionStartedAtKey(fields.识别开始时间) }
  }
  const existing = recognitionStartedAtKey(fields.识别开始时间)
  if (existing) return { changed: false, startedAt: existing }
  const startedAt = now.toISOString()
  fields.识别开始时间 = startedAt
  return { changed: true, startedAt }
}

export function recognitionTimeoutIdempotencyKey(quoteId: string, startedAt: string) {
  return `quote.recognition.timeout:${quoteId}:${startedAt}`
}

export async function cancelRecognitionTimeout(client: JobWriter, quoteId: string, startedAt?: string | null) {
  // Delete unfinished watches so the same startedAt can be rescheduled after a false cancel.
  // Completed timeout jobs keep their idempotency key and will not re-alert.
  if (startedAt) {
    await client.query(
      `DELETE FROM jobs
        WHERE job_type = 'quote.recognition.timeout'
          AND payload->>'quoteId' = $1
          AND status IN ('pending', 'retrying')
          AND payload->>'startedAt' IS DISTINCT FROM $2`,
      [quoteId, startedAt],
    )
    return
  }
  await client.query(
    `DELETE FROM jobs
      WHERE job_type = 'quote.recognition.timeout'
        AND payload->>'quoteId' = $1
        AND status IN ('pending', 'retrying')`,
    [quoteId],
  )
}

export async function scheduleRecognitionTimeout(
  client: JobWriter,
  input: { quoteId: string; recordId: string | null; startedAt: string; now?: Date },
) {
  const start = Date.parse(input.startedAt)
  if (!Number.isFinite(start)) return
  const now = input.now ?? new Date()
  const availableAt = new Date(start + RECOGNITION_TIMEOUT_MS)
  await enqueueJob(
    client,
    'quote.recognition.timeout',
    { quoteId: input.quoteId, recordId: input.recordId, startedAt: input.startedAt },
    {
      availableAt: availableAt > now ? availableAt : now,
      idempotencyKey: recognitionTimeoutIdempotencyKey(input.quoteId, input.startedAt),
    },
  )
}

export async function syncRecognitionWatch(
  client: JobWriter,
  input: { quoteId: string; recordId: string | null; fields: Record<string, unknown>; deleted?: boolean },
) {
  if (input.deleted) {
    await cancelRecognitionTimeout(client, input.quoteId)
    return
  }
  const status = text(input.fields.识别状态)
  const startedAt = recognitionStartedAtKey(input.fields.识别开始时间)
  if (status !== '识别中' || !startedAt) {
    await cancelRecognitionTimeout(client, input.quoteId)
    return
  }
  await cancelRecognitionTimeout(client, input.quoteId, startedAt)
  await scheduleRecognitionTimeout(client, { quoteId: input.quoteId, recordId: input.recordId, startedAt })
}

export async function handleRecognitionTimeout(
  pool: Pool,
  config: AppConfig,
  payload: { quoteId: string; recordId?: string; startedAt?: string },
) {
  const quoteId = payload.quoteId
  const startedAt = payload.startedAt ?? ''
  const recordId = payload.recordId ?? null
  if (!quoteId || !startedAt) return
  const result = await pool.query<{ id: string; deleted_at: Date | string | null; payload: unknown; feishu_record_id: string | null }>(
    `SELECT id, deleted_at, payload, feishu_record_id FROM quotes WHERE id = $1 LIMIT 1`,
    [quoteId],
  )
  const quote = result.rows[0]
  if (!quote || quote.deleted_at) return
  const fields = quotePayloadFields(quote.payload)
  if (text(fields.识别状态) !== '识别中') return
  if (recognitionStartedAtKey(fields.识别开始时间) !== startedAt) return

  const remoteId = recordId || quote.feishu_record_id
  if (remoteId && config.FEISHU_QUOTE_BASE_TOKEN && config.FEISHU_QUOTE_TABLE_ID) {
    try {
      const remote = await getQuoteRecord(config, remoteId)
      const remoteFields = remote.fields ?? {}
      const remoteStatus = text(remoteFields.识别状态)
      const remoteStarted = recognitionStartedAtKey(remoteFields.识别开始时间)
      if (remoteStatus !== '识别中' || (remoteStarted && remoteStarted !== startedAt)) {
        await applyQuoteRecordFromFeishu(pool, config, remote)
        return
      }
    } catch {
      // Local status is enough to alert; a failed Feishu GET must not retry for 5 more minutes.
    }
  }

  const displayId = remoteId || quoteId
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const locked = await client.query<{ id: string; deleted_at: Date | string | null; payload: unknown }>(
      `SELECT id, deleted_at, payload FROM quotes WHERE id = $1 FOR UPDATE`,
      [quoteId],
    )
    const current = locked.rows[0]
    if (!current || current.deleted_at) {
      await client.query('COMMIT')
      return
    }
    const currentFields = quotePayloadFields(current.payload)
    if (text(currentFields.识别状态) !== '识别中' || recognitionStartedAtKey(currentFields.识别开始时间) !== startedAt) {
      await client.query('COMMIT')
      return
    }
    await recordSimilarAlert(client, {
      operationType: 'quote.recognition.timeout',
      feishuTable: config.FEISHU_QUOTE_TABLE_ID ?? 'quote',
      errorCode: 'recognition_timeout',
      message: `报价 ${displayId} 自识别开始已超过 5 分钟仍为识别中。`,
      entityType: 'quote',
      entityId: quoteId,
      actionUrl: `${config.PUBLIC_BASE_URL ?? config.WEB_BASE_URL}/quotes/${encodeURIComponent(displayId)}`,
      notificationType: 'quote.recognition_timeout',
      title: '报价识别超时',
      deliveryChannel: 'feishu',
    })
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}
