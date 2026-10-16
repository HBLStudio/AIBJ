import fs from 'node:fs/promises'
import path from 'node:path'
import type { Pool, PoolClient } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { preRecognitionTableId } from '../../shared/config.js'
import { createBitableRecord, getBitableRecord, uploadBitableImage } from './feishu-base.js'
import { enqueueJob } from './job-enqueue.js'
import type { JobRow, PreRecognitionJobView, Queryable } from './pre-recognition-create.js'
import { notifyJob, viewFromRow } from './pre-recognition-create.js'
import { boundPreRecognitionOutput, readPreRecognitionEventOutput } from './pre-recognition-event-output.js'
export { createPreRecognitionJob, MAX_PRE_RECOGNITION_IMAGES } from './pre-recognition-create.js'
export type { PreRecognitionJobView, PreRecognitionStatus } from './pre-recognition-create.js'

export const PRE_RECOGNITION_OUTPUT_FIELD = '输出结果'
export const PRE_RECOGNITION_IMAGE_FIELD = '产品图片'
export const PRE_RECOGNITION_DESCRIPTION_FIELD = '描述'
export const PRE_RECOGNITION_SALESPERSON_FIELD = '业务员'
export const MAX_PRE_RECOGNITION_DESCRIPTION = 2_000
export const MAX_PRE_RECOGNITION_OUTPUT = 16_000
export const MAX_CLIENT_PRODUCT_ID = 120
const CLIENT_PRODUCT_ID_PATTERN = /^[\w.:-]{1,120}$/

type ImageRow = {
  asset_id: string
  storage_path: string
  original_name: string
  content_type: string | null
  sort_order: number
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

export function normalizeClientProductId(value: unknown) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!CLIENT_PRODUCT_ID_PATTERN.test(trimmed) || trimmed.length > MAX_CLIENT_PRODUCT_ID) return null
  return trimmed
}

export function normalizePreRecognitionDescription(value: unknown) {
  if (value == null) return ''
  if (typeof value !== 'string') return null
  if (value.length > MAX_PRE_RECOGNITION_DESCRIPTION) return null
  return value.trim()
}

export function extractPreRecognitionOutput(fields: Record<string, unknown> | null | undefined) {
  return boundPreRecognitionOutput(fields?.[PRE_RECOGNITION_OUTPUT_FIELD])
}

async function enqueuePreRecognitionIm(
  client: Queryable,
  job: Pick<JobRow, 'id' | 'salesperson_union_id' | 'output_result'>,
) {
  const preview = (job.output_result ?? '').trim().slice(0, 160)
  const body = preview
    ? `生产要求预识别已完成：${preview}`
    : '生产要求预识别已完成，请查看新建报价中的补充描述。'
  const notification = await client.query<{ id: string }>(
    `INSERT INTO notifications
       (recipient_union_id, notification_type, title, body, entity_type, entity_id, action_url, source, delivery_channel, feishu_status, dedupe_key)
     VALUES ($1, 'quote.pre_recognition', '生产要求预识别完成', $2, 'pre_recognition', $3, NULL, 'recognition', 'feishu', 'pending', $4)
     ON CONFLICT (recipient_union_id, dedupe_key) WHERE (dedupe_key IS NOT NULL) DO UPDATE
       SET title = EXCLUDED.title, body = EXCLUDED.body, entity_id = EXCLUDED.entity_id,
           read_at = NULL, feishu_status = 'pending'
     RETURNING id`,
    [job.salesperson_union_id, body, job.id, `quote.pre_recognition:${job.id}`],
  )
  const notificationId = notification.rows[0]?.id
  if (!notificationId) return
  const outbox = await client.query<{ id: string }>(
    `INSERT INTO outbox_messages (topic, aggregate_type, aggregate_id, payload, idempotency_key)
     VALUES ('feishu.notification.quote.pre_recognition', 'pre_recognition', $1, $2, $3)
     ON CONFLICT (idempotency_key) WHERE (idempotency_key IS NOT NULL) DO UPDATE SET payload = EXCLUDED.payload
     RETURNING id`,
    [job.id, { jobId: job.id, notificationId }, `feishu.notification.quote.pre_recognition:${notificationId}`],
  )
  await enqueueJob(client, 'feishu.notification.quote.pre_recognition', {
    jobId: job.id,
    notificationId,
    outboxId: outbox.rows[0]?.id,
  })
}

async function applyOutput(
  client: PoolClient,
  job: JobRow,
  output: string,
) {
  const previousOutput = job.output_result?.trim() ?? ''
  const alreadyCompleted = job.status === 'completed'
  const alreadyNotified = Boolean(job.notified_at)
  if (alreadyCompleted && previousOutput === output && alreadyNotified) return { changed: false, row: job }
  const updated = await client.query<JobRow>(
    `UPDATE quote_pre_recognition_jobs
        SET output_result = $2,
            status = 'completed',
            last_error = NULL,
            completed_at = COALESCE(completed_at, now()),
            notified_at = COALESCE(notified_at, now()),
            updated_at = now()
      WHERE id = $1
      RETURNING id, client_product_id, salesperson_union_id, description_input, output_result,
                feishu_record_id, status, last_error, notified_at`,
    [job.id, output],
  )
  const row = updated.rows[0]
  if (!row) return { changed: false, row: job }
  if (!alreadyNotified) await enqueuePreRecognitionIm(client, row)
  await notifyJob(client, row)
  return { changed: true, row }
}

export async function getPreRecognitionJob(
  pool: Queryable,
  jobId: string,
  salespersonUnionId: string,
): Promise<PreRecognitionJobView | null> {
  const result = await pool.query<JobRow>(
    `SELECT id, client_product_id, salesperson_union_id, description_input, output_result,
            feishu_record_id, status, last_error, notified_at
       FROM quote_pre_recognition_jobs
      WHERE id = $1 AND salesperson_union_id = $2`,
    [jobId, salespersonUnionId],
  )
  const row = result.rows[0]
  return row ? viewFromRow(row) : null
}

async function loadJobImages(pool: Queryable, jobId: string) {
  const result = await pool.query<ImageRow>(
    `SELECT a.id AS asset_id, a.storage_path, a.original_name, a.content_type, i.sort_order
       FROM quote_pre_recognition_images i
       JOIN file_assets a ON a.id = i.asset_id
      WHERE i.job_id = $1 AND a.deleted_at IS NULL
      ORDER BY i.sort_order`,
    [jobId],
  )
  return result.rows
}

export async function pushPreRecognitionToFeishu(pool: Pool, config: AppConfig, jobId: string) {
  const baseToken = config.FEISHU_QUOTE_BASE_TOKEN
  const tableId = preRecognitionTableId(config)
  if (!baseToken) throw new Error('feishu_quote_base_not_configured')

  const loaded = await pool.query<JobRow>(
    `SELECT id, client_product_id, salesperson_union_id, description_input, output_result,
            feishu_record_id, status, last_error, notified_at
       FROM quote_pre_recognition_jobs
      WHERE id = $1`,
    [jobId],
  )
  const job = loaded.rows[0]
  if (!job) throw new Error('pre_recognition_job_not_found')
  if (job.status === 'completed' || job.status === 'failed') return

  let recordId = job.feishu_record_id
  if (!recordId) {
    const images = await loadJobImages(pool, jobId)
    if (!images.length) throw new Error('pre_recognition_images_required')
    const fileTokens: string[] = []
    for (const image of images) {
      const buffer = await fs.readFile(path.resolve(config.BUSINESS_DATA_DIR, image.storage_path)).catch(() => null)
      if (!buffer) throw new Error('quote_asset_missing')
      fileTokens.push(await uploadBitableImage(config, {
        filename: image.original_name || 'image.png',
        mimetype: image.content_type || 'image/png',
        buffer,
      }, baseToken))
    }
    const fields: Record<string, unknown> = {
      [PRE_RECOGNITION_IMAGE_FIELD]: fileTokens.map((file_token) => ({ file_token })),
      [PRE_RECOGNITION_SALESPERSON_FIELD]: [{ id: job.salesperson_union_id }],
    }
    const description = job.description_input.trim()
    if (description) fields[PRE_RECOGNITION_DESCRIPTION_FIELD] = description
    const created = await createBitableRecord(config, baseToken, tableId, fields)
    recordId = created.record_id
    const waiting = await pool.query<JobRow>(
      `UPDATE quote_pre_recognition_jobs
          SET feishu_record_id = $2,
              status = CASE WHEN status IN ('completed', 'failed') THEN status ELSE 'waiting_ai' END,
              last_error = NULL,
              updated_at = now()
        WHERE id = $1
        RETURNING id, client_product_id, salesperson_union_id, description_input, output_result,
                  feishu_record_id, status, last_error, notified_at`,
      [jobId, recordId],
    )
    const waitingRow = waiting.rows[0]
    if (waitingRow && waitingRow.status === 'waiting_ai') await notifyJob(pool, waitingRow)
  }

  const record = await getBitableRecord(config, baseToken, tableId, recordId)
  let output = extractPreRecognitionOutput(record.fields ?? {})
  if (!output) {
    output = await readPreRecognitionEventOutput(pool, config, {
      eventId: '',
      baseToken,
      tableId,
      recordId,
      fieldName: PRE_RECOGNITION_OUTPUT_FIELD,
    })
  }
  if (!output) return
  await applyPreRecognitionOutputByRecordId(pool, recordId, output)
}

export async function applyPreRecognitionOutputByRecordId(pool: Pool, recordId: string, output: string) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const locked = await client.query<JobRow>(
      `SELECT id, client_product_id, salesperson_union_id, description_input, output_result,
              feishu_record_id, status, last_error, notified_at
         FROM quote_pre_recognition_jobs
        WHERE feishu_record_id = $1
        FOR UPDATE`,
      [recordId],
    )
    const job = locked.rows[0]
    if (!job) {
      await client.query('COMMIT')
      return { applied: false }
    }
    const result = await applyOutput(client, job, output)
    await client.query('COMMIT')
    return { applied: result.changed }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

export async function syncPreRecognitionFromFeishu(pool: Pool, config: AppConfig, recordId: string, eventId = '') {
  const trimmed = recordId.trim()
  if (!trimmed) return { applied: false }
  const existing = await pool.query<{ id: string }>(
    `SELECT id FROM quote_pre_recognition_jobs WHERE feishu_record_id = $1`,
    [trimmed],
  )
  if (!existing.rows[0]) return { applied: false }

  const baseToken = config.FEISHU_QUOTE_BASE_TOKEN
  const tableId = preRecognitionTableId(config)
  if (!baseToken) throw new Error('feishu_quote_base_not_configured')
  const record = await getBitableRecord(config, baseToken, tableId, trimmed)
  let output = extractPreRecognitionOutput(record.fields ?? {})
  // The record API omits 输出结果 even after Feishu AI has written it. The change event still carries the text.
  if (!output) {
    output = await readPreRecognitionEventOutput(pool, config, {
      eventId,
      baseToken,
      tableId,
      recordId: trimmed,
      fieldName: PRE_RECOGNITION_OUTPUT_FIELD,
    })
  }
  if (!output) return { applied: false }
  return applyPreRecognitionOutputByRecordId(pool, trimmed, output)
}

export async function markPreRecognitionJobFailed(
  pool: Pool,
  jobId: string,
  error: unknown,
  lastAttempt: boolean,
) {
  const message = errorMessage(error).slice(0, 2_000)
  if (!lastAttempt) {
    await pool.query(
      `UPDATE quote_pre_recognition_jobs
          SET last_error = $2, updated_at = now()
        WHERE id = $1 AND status IN ('pending', 'waiting_ai')`,
      [jobId, message],
    )
    return
  }
  const updated = await pool.query<JobRow>(
    `UPDATE quote_pre_recognition_jobs
        SET status = 'failed',
            last_error = $2,
            updated_at = now()
      WHERE id = $1 AND status IN ('pending', 'waiting_ai')
      RETURNING id, client_product_id, salesperson_union_id, description_input, output_result,
                feishu_record_id, status, last_error, notified_at`,
    [jobId, message],
  )
  const row = updated.rows[0]
  if (row) await notifyJob(pool, row)
}

export async function markPreRecognitionRecordFailed(
  pool: Pool,
  recordId: string,
  error: unknown,
  lastAttempt: boolean,
) {
  const trimmed = recordId.trim()
  if (!trimmed) return
  const message = errorMessage(error).slice(0, 2_000)
  if (!lastAttempt) {
    await pool.query(
      `UPDATE quote_pre_recognition_jobs
          SET last_error = $2, updated_at = now()
        WHERE feishu_record_id = $1 AND status IN ('pending', 'waiting_ai')`,
      [trimmed, message],
    )
    return
  }
  const updated = await pool.query<JobRow>(
    `UPDATE quote_pre_recognition_jobs
        SET status = 'failed',
            last_error = $2,
            updated_at = now()
      WHERE feishu_record_id = $1 AND status IN ('pending', 'waiting_ai')
      RETURNING id, client_product_id, salesperson_union_id, description_input, output_result,
                feishu_record_id, status, last_error, notified_at`,
    [trimmed, message],
  )
  const row = updated.rows[0]
  if (row) await notifyJob(pool, row)
}
