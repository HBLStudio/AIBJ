import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { kGoldPlainChainQuoteFields, normalizeKGoldPlainChainSku } from '../../shared/k-gold-plain-chain.js'
import { MAX_IMAGE_UPLOAD_TOTAL_BYTES } from '../../shared/upload-limits.js'
import { type BaseImage } from './feishu-base.js'
import { enqueueJob } from './job-enqueue.js'
import { lookupKGoldPlainChainMatches } from './k-gold-plain-chain-match.js'
import { validateQuoteImageUploads } from './quote-image-write.js'
import { insertQuoteSaveRecord } from './quote-save-records.js'
import { MAX_PRODUCT_IMAGES } from './quote-store-formatters.js'
import { quoteCreationBatchTime, type QuoteCreationBatch } from './quote-creation-batch.js'
import { authorizeProjectCreation, claimProjectCreation, type PublicProjectCreation } from './public-project-owner.js'


export type QuoteSubmitter = {
  userId: string | null
  unionId: string
  name: string
  actingAsRole?: string | null
}


export type LocalQuoteProduct = {
  description: string
  material: string
  style: string
  customer: string
  sku?: string
  supplierNote?: string
  images: BaseImage[]
  cadImages?: BaseImage[]
}


export type QuoteCreationIdempotency = {
  key: string
  fingerprint: string
}

async function assertQuoteCadUploader(client: Pick<Pool, 'query'>, person?: QuoteSubmitter | null) {
  if (person?.userId && (await client.query(
    `SELECT u.id FROM users u
       JOIN role_assignments ra ON ra.user_id = u.id AND ra.is_active = true
       JOIN roles r ON r.id = ra.role_id AND r.code = 'design_dev'
      WHERE u.id = $1 AND u.feishu_union_id = $2 AND u.is_active = true
      FOR SHARE OF u, ra`, [person.userId, person.unionId],
  )).rows.length) return
  throw Object.assign(new Error('quote_cad_upload_forbidden'), { statusCode: 403 })
}


export async function createLocalQuotes(pool: Pool, config: AppConfig, products: LocalQuoteProduct[], submitter?: QuoteSubmitter | null, idempotency?: QuoteCreationIdempotency, batch?: QuoteCreationBatch, project?: PublicProjectCreation) {
  if (!Array.isArray(products) || products.length === 0 || products.length > 100) throw new Error('invalid_products')
  if (project && (products.length !== 1 || project.kind !== 'quote')) throw new Error('invalid_products')
  let totalImageBytes = 0
  for (const product of products) {
    if (!product || typeof product !== 'object' || Array.isArray(product)) throw new Error('invalid_products')
    if (product.supplierNote !== undefined && (typeof product.supplierNote !== 'string' || product.supplierNote.trim().length > 2000)) throw new Error('product_fields_required')
    if (product.supplierNote?.trim() && !submitter?.unionId) throw new Error('product_fields_required')
    if (typeof product.description !== 'string' || typeof product.material !== 'string' || typeof product.style !== 'string' || typeof product.customer !== 'string' || !product.description.trim() || !product.material.trim() || !product.style.trim() || !product.customer.trim()) throw new Error('product_fields_required')
    if (!Array.isArray(product.images) || product.images.length === 0 || product.images.length > MAX_PRODUCT_IMAGES) throw new Error('product_images_required')
    if (!Array.isArray(product.cadImages ?? []) || (product.cadImages ?? []).length > 10) throw new Error('product_cad_images_invalid')
    validateQuoteImageUploads(product.images)
    validateQuoteImageUploads(product.cadImages ?? [])
    totalImageBytes += [...product.images, ...(product.cadImages ?? [])].reduce((total, image) => total + image.buffer.byteLength, 0)
  }
  if (totalImageBytes > MAX_IMAGE_UPLOAD_TOTAL_BYTES) throw new Error('image_total_too_large')
  const client = await pool.connect()
  const created: string[] = []
  const writtenFiles: string[] = []
  let commitAttempted = false
  try {
    await client.query('BEGIN')
    const projectPeople = project ? await authorizeProjectCreation(client, config, project) : null
    const owner = projectPeople?.owner ?? submitter
    const projectClaim = project ? await claimProjectCreation(client, project) : null
    if (projectClaim?.replay) {
      await authorizeProjectCreation(client, config, project!)
      await client.query('COMMIT')
      return [projectClaim.entityId]
    }
    if (idempotency && !project) {
      const claimed = await client.query<{ owner_union_id: string; request_fingerprint: string; quote_ids: string[] }>(
        `INSERT INTO quote_creation_requests (idempotency_key, owner_union_id, request_fingerprint)
         VALUES ($1, $2, $3)
         ON CONFLICT (idempotency_key) DO NOTHING
         RETURNING owner_union_id, request_fingerprint, quote_ids`,
        [idempotency.key, owner?.unionId ?? '', idempotency.fingerprint],
      )
      const inserted = Boolean(claimed.rows[0])
      const existing = claimed.rows[0] ?? (await client.query<{ owner_union_id: string; request_fingerprint: string; quote_ids: string[] }>(
        `SELECT owner_union_id, request_fingerprint, quote_ids
           FROM quote_creation_requests
          WHERE idempotency_key = $1
          FOR UPDATE`,
        [idempotency.key],
      )).rows[0]
      if (!existing) throw new Error('quote_creation_idempotency_claim_missing')
      if (existing.owner_union_id !== (owner?.unionId ?? '') || existing.request_fingerprint !== idempotency.fingerprint) throw new Error('quote_creation_idempotency_key_reused')
      if (existing.quote_ids.length > 0) {
        if (project) await authorizeProjectCreation(client, config, project)
        await client.query('COMMIT')
        return existing.quote_ids
      }
      if (!inserted) throw new Error('quote_creation_idempotency_in_progress')
    }
    if (products.some((product) => product.cadImages?.length)) await assertQuoteCadUploader(client, owner)
    const uploadBatchId = batch?.id ?? crypto.randomUUID()
    const batchTime = batch ? await quoteCreationBatchTime(client, batch, submitter?.userId ?? null) : null
    const catalogMatches = await lookupKGoldPlainChainMatches(client, products)
    for (const [index, product] of products.entries()) {
      const quoteId = projectClaim?.entityId ?? crypto.randomUUID()
      const uploadSeq = batch?.sequence ?? index + 1
      const imageMeta: Array<Record<string, unknown>> = []
      const cadImageMeta: Array<Record<string, unknown>> = []
      for (const [images, metadata] of [[product.images, imageMeta], [product.cadImages ?? [], cadImageMeta]] as const) {
        for (const image of images) {
          const assetId = crypto.randomUUID()
          const sha256 = crypto.createHash('sha256').update(image.buffer).digest('hex')
          const safeName = (image.filename || 'image.bin').replace(/[^\w.-]+/g, '_')
          const storagePath = path.posix.join('quote-assets', quoteId, `${assetId}-${safeName}`)
          const absolutePath = path.resolve(config.BUSINESS_DATA_DIR, storagePath)
          await fs.mkdir(path.dirname(absolutePath), { recursive: true })
          await fs.writeFile(absolutePath, image.buffer)
          writtenFiles.push(absolutePath)
          await client.query(
            `INSERT INTO file_assets (id, storage_path, original_name, content_type, byte_size, sha256, access_scope)
           VALUES ($1, $2, $3, $4, $5, $6, 'quote')`,
            [assetId, storagePath, image.filename || safeName, image.mimetype, image.buffer.byteLength, sha256],
          )
          metadata.push({ asset_id: assetId, name: image.filename || safeName, content_type: image.mimetype })
        }
      }
      const salesperson = owner ? [{ id: owner.unionId, name: owner.name, id_type: 'union_id' }] : []
      const sku = typeof product.sku === 'string' ? product.sku.trim() : ''
      const catalog = catalogMatches.get(normalizeKGoldPlainChainSku(sku))
      let payload: Record<string, unknown> = {
        fields: {
          产品描述: product.description,
          材质: product.material,
          款式: product.style,
          客户名称: product.customer,
          SKU: sku,
          报价ID: quoteId,
          本地版本: 1,
          业务状态: '业务确认',
          产品图片: imageMeta,
          CAD图: cadImageMeta,
          ...(catalog ? kGoldPlainChainQuoteFields(catalog) : { 识别状态: '识别中', 触发识别: true }),
          ...(salesperson.length ? { 业务员: salesperson } : {}),
        },
      }
      const inserted = await client.query<{ payload: Record<string, unknown> }>(
        `INSERT INTO quotes (id, owner_id, status, payload, sync_status, upload_batch_id, upload_seq, created_at)
         VALUES ($1, $2, 'business_confirmation', $3, 'pending', $4, $5, COALESCE($6::timestamptz, now())) RETURNING payload`,
        [quoteId, owner?.userId ?? null, payload, uploadBatchId, uploadSeq, batchTime],
      )
      if (project) payload = inserted.rows[0].payload
      await client.query('INSERT INTO quote_snapshots (quote_id, version, payload) VALUES ($1, 1, $2)', [quoteId, payload])
      if (product.supplierNote?.trim()) {
        await client.query(
          `INSERT INTO quote_comments (id, quote_id, author_union_id, author_name, body, comment_type)
           VALUES ($1, $2, $3, $4, $5, 'supplier_note')`,
          [crypto.randomUUID(), quoteId, submitter!.unionId, submitter!.name, product.supplierNote.trim()],
        )
      }
      await client.query(
        `INSERT INTO audit_logs (id, actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
         VALUES ($1, $2, $3, 'quote.create', 'quote', $4, '{}'::jsonb, $5, 'web')`,
        [crypto.randomUUID(), submitter?.userId ?? null, submitter?.actingAsRole ?? null, quoteId, payload],
      )
      await insertQuoteSaveRecord(client, {
        quoteId,
        actorId: submitter?.userId ?? null,
        action: 'quote.create.save',
        version: 1,
        beforeValue: {},
        afterValue: payload,
      })
      const createOutbox = await client.query<{ id: string }>(
        `INSERT INTO outbox_messages (topic, aggregate_type, aggregate_id, payload, idempotency_key)
         VALUES ('feishu.quote.create', 'quote', $1, $2, $3) RETURNING id`,
        [quoteId, { quoteId }, `feishu.quote.create:${quoteId}`],
      )
      await enqueueJob(client, 'feishu.quote.create', { quoteId, outboxId: createOutbox.rows[0]?.id })
      created.push(quoteId)
    }
    if (idempotency && !project) {
      await client.query(
        `UPDATE quote_creation_requests SET quote_ids = $2 WHERE idempotency_key = $1`,
        [idempotency.key, created],
      )
    }
    if (project) await authorizeProjectCreation(client, config, project)
    commitAttempted = true
    await client.query('COMMIT')
    return created
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    // A lost COMMIT acknowledgement may mean the files are already referenced.
    if (!commitAttempted) await Promise.allSettled(writtenFiles.map((filePath) => fs.rm(filePath, { force: true })))
    throw error
  } finally {
    client.release()
  }
}
