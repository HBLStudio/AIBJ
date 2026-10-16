import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { Pool, PoolClient } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import type { BaseImage } from './feishu-base.js'
import { enqueueJob } from './job-enqueue.js'
import { publishPreRecognitionUpdated, type PreRecognitionEvent } from './pre-recognition-events.js'
import { validateQuoteImageUploads } from './quote-image-write.js'

export const MAX_PRE_RECOGNITION_IMAGES = 100


export type PreRecognitionStatus = PreRecognitionEvent['status']


export type PreRecognitionJobView = {
  jobId: string
  clientProductId: string
  status: PreRecognitionStatus
  outputResult: string | null
  lastError: string | null
}


export type JobRow = {
  id: string
  client_product_id: string
  salesperson_union_id: string
  description_input: string
  output_result: string | null
  feishu_record_id: string | null
  status: PreRecognitionStatus
  last_error: string | null
  notified_at: Date | string | null
}


export type Queryable = Pick<Pool | PoolClient, 'query'>


export function viewFromRow(row: Pick<JobRow, 'id' | 'client_product_id' | 'status' | 'output_result' | 'last_error'>): PreRecognitionJobView {
  return {
    jobId: row.id,
    clientProductId: row.client_product_id,
    status: row.status,
    outputResult: row.output_result,
    lastError: row.last_error,
  }
}


export async function notifyJob(pool: Queryable, row: JobRow) {
  await publishPreRecognitionUpdated(pool, {
    jobId: row.id,
    clientProductId: row.client_product_id,
    salespersonUnionId: row.salesperson_union_id,
    status: row.status,
  })
}


export async function createPreRecognitionJob(
  pool: Pool,
  config: AppConfig,
  input: {
    clientProductId: string
    salespersonUnionId: string
    description: string
    images: BaseImage[]
    actorId: string | null
    actingAsRole?: string | null
  },
): Promise<PreRecognitionJobView> {
  if (!input.salespersonUnionId.trim() || input.salespersonUnionId.startsWith('ou_')) {
    throw new Error('pre_recognition_salesperson_invalid')
  }
  if (!input.images.length) throw new Error('pre_recognition_images_required')
  if (input.images.length > MAX_PRE_RECOGNITION_IMAGES) throw new Error('pre_recognition_images_too_many')
  validateQuoteImageUploads(input.images)

  const client = await pool.connect()
  const writtenFiles: string[] = []
  try {
    await client.query('BEGIN')
    const existing = await client.query<JobRow>(
      `SELECT id, client_product_id, salesperson_union_id, description_input, output_result,
              feishu_record_id, status, last_error, notified_at
         FROM quote_pre_recognition_jobs
        WHERE salesperson_union_id = $1
          AND client_product_id = $2
          AND status IN ('pending', 'waiting_ai')
        ORDER BY created_at DESC
        LIMIT 1
        FOR UPDATE`,
      [input.salespersonUnionId, input.clientProductId],
    )
    if (existing.rows[0]) {
      await client.query('COMMIT')
      return viewFromRow(existing.rows[0])
    }

    const jobId = crypto.randomUUID()
    await client.query(
      `INSERT INTO quote_pre_recognition_jobs
         (id, client_product_id, salesperson_union_id, description_input, status)
       VALUES ($1, $2, $3, $4, 'pending')`,
      [jobId, input.clientProductId, input.salespersonUnionId, input.description],
    )
    for (const [index, image] of input.images.entries()) {
      const assetId = crypto.randomUUID()
      const sha256 = crypto.createHash('sha256').update(image.buffer).digest('hex')
      const safeName = (image.filename || 'image.bin').replace(/[^\w.-]+/g, '_')
      const storagePath = path.posix.join('pre-recognition-assets', jobId, `${assetId}-${safeName}`)
      const absolutePath = path.resolve(config.BUSINESS_DATA_DIR, storagePath)
      await fs.mkdir(path.dirname(absolutePath), { recursive: true })
      await fs.writeFile(absolutePath, image.buffer)
      writtenFiles.push(absolutePath)
      await client.query(
        `INSERT INTO file_assets (id, storage_path, original_name, content_type, byte_size, sha256, access_scope)
         VALUES ($1, $2, $3, $4, $5, $6, 'pre_recognition')`,
        [assetId, storagePath, image.filename || safeName, image.mimetype, image.buffer.byteLength, sha256],
      )
      await client.query(
        `INSERT INTO quote_pre_recognition_images (job_id, asset_id, sort_order)
         VALUES ($1, $2, $3)`,
        [jobId, assetId, index],
      )
    }
    await client.query(
      `INSERT INTO audit_logs (id, actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
       VALUES (gen_random_uuid(), $1, $2, 'quote.pre_recognition.create', 'pre_recognition', $3, '{}'::jsonb, $4, 'web')`,
      [
        input.actorId,
        input.actingAsRole ?? null,
        jobId,
        { clientProductId: input.clientProductId, imageCount: input.images.length },
      ],
    )
    const outbox = await client.query<{ id: string }>(
      `INSERT INTO outbox_messages (topic, aggregate_type, aggregate_id, payload, idempotency_key)
       VALUES ('feishu.pre_recognition.create', 'pre_recognition', $1, $2, $3) RETURNING id`,
      [jobId, { jobId }, `feishu.pre_recognition.create:${jobId}`],
    )
    await enqueueJob(client, 'feishu.pre_recognition.create', { jobId, outboxId: outbox.rows[0]?.id })
    const row: JobRow = {
      id: jobId,
      client_product_id: input.clientProductId,
      salesperson_union_id: input.salespersonUnionId,
      description_input: input.description,
      output_result: null,
      feishu_record_id: null,
      status: 'pending',
      last_error: null,
      notified_at: null,
    }
    await notifyJob(client, row)
    await client.query('COMMIT')
    return viewFromRow(row)
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    await Promise.all(writtenFiles.map((filePath) => fs.unlink(filePath).catch(() => undefined)))
    throw error
  } finally {
    client.release()
  }
}
