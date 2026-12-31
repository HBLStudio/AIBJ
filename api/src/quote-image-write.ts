import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { PoolClient } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { assertImageUploadNotTooSmall } from '../../shared/image-dimensions.js'
import { MAX_IMAGE_UPLOAD_BYTES, MAX_IMAGE_UPLOAD_TOTAL_BYTES } from '../../shared/upload-limits.js'
import type { BaseImage } from './feishu-base.js'
import { parseQuotePayload, quotePayloadFields } from './quote-payload.js'
import { enqueueQuoteProductUpdate, insertQuoteSaveRecord } from './quote-save-records.js'
import {
  MAX_PRODUCT_IMAGES,
  isBaseImage,
  normalizeQuoteImageMetadata,
  quoteImageIdentity,
  text,
} from './quote-store-formatters.js'

type QueryClient = Pick<PoolClient, 'query'>

const MAX_KEEP_JSON_CHARS = 20_000
const IMAGE_ID_PATTERN = /^(asset|token):.{1,200}$/

export function parseQuoteImageKeep(value: unknown): string[] | null {
  if (typeof value !== 'string' || value.length > MAX_KEEP_JSON_CHARS) return null
  try {
    const parsed = JSON.parse(value) as unknown
    if (!Array.isArray(parsed) || parsed.length > MAX_PRODUCT_IMAGES) return null
    if (parsed.some((item) => typeof item !== 'string' || !IMAGE_ID_PATTERN.test(item))) return null
    return parsed
  } catch {
    return null
  }
}

export function defaultQuoteImageInsertAt(fileCount: number, keepCount: number) {
  return Array.from({ length: fileCount }, (_, index) => keepCount + index)
}

export function parseQuoteImageInsertAt(value: unknown, fileCount: number, keepCount: number): number[] | null {
  if (fileCount === 0) {
    if (value == null || value === '') return []
    if (typeof value !== 'string' || value.length > 4_000) return null
    try {
      const parsed = JSON.parse(value) as unknown
      return Array.isArray(parsed) && parsed.length === 0 ? [] : null
    } catch {
      return null
    }
  }
  if (value == null || value === '') return defaultQuoteImageInsertAt(fileCount, keepCount)
  if (typeof value !== 'string' || value.length > 4_000) return null
  try {
    const parsed = JSON.parse(value) as unknown
    if (!Array.isArray(parsed) || parsed.length !== fileCount) return null
    if (parsed.some((item) => typeof item !== 'number' || !Number.isInteger(item))) return null
    return parsed
  } catch {
    return null
  }
}

export function assembleQuoteImages(
  current: Array<Record<string, unknown>>,
  keepIds: string[],
  newImages: Array<Record<string, unknown>>,
  insertAt: number[],
) {
  const byId = new Map<string, Record<string, unknown>>()
  for (const image of current) {
    const id = quoteImageIdentity(image)
    if (id && !byId.has(id)) byId.set(id, image)
  }
  if (new Set(keepIds).size !== keepIds.length) throw new Error('quote_images_invalid')
  if (keepIds.some((id) => !byId.has(id))) throw new Error('quote_images_invalid')
  if (insertAt.length !== newImages.length) throw new Error('quote_images_invalid')
  const finalLength = keepIds.length + newImages.length
  if (finalLength < 1) throw new Error('quote_images_required')
  if (finalLength > MAX_PRODUCT_IMAGES) throw new Error('quote_images_too_many')
  if (new Set(insertAt).size !== insertAt.length) throw new Error('quote_images_invalid')
  if (insertAt.some((index) => index < 0 || index >= finalLength)) throw new Error('quote_images_invalid')

  const kept = keepIds.map((id) => byId.get(id)!)
  const slots: Array<Record<string, unknown> | undefined> = Array.from({ length: finalLength })
  insertAt.forEach((index, fileIndex) => {
    slots[index] = newImages[fileIndex]
  })
  let keepCursor = 0
  for (let index = 0; index < finalLength; index += 1) {
    if (slots[index]) continue
    slots[index] = kept[keepCursor]
    keepCursor += 1
  }
  if (keepCursor !== kept.length) throw new Error('quote_images_invalid')
  return slots as Array<Record<string, unknown>>
}

export function validateQuoteImageUploads(files: BaseImage[]) {
  if (files.some((image) => !isBaseImage(image))) throw new Error('product_image_invalid')
  if (files.some((image) => !image.mimetype.startsWith('image/'))) throw new Error('product_image_type_invalid')
  if (files.some((image) => image.buffer.byteLength > MAX_IMAGE_UPLOAD_BYTES)) throw new Error('image_too_large')
  files.forEach((image) => assertImageUploadNotTooSmall(image.buffer))
  const total = files.reduce((sum, image) => sum + image.buffer.byteLength, 0)
  if (total > MAX_IMAGE_UPLOAD_TOTAL_BYTES) throw new Error('image_total_too_large')
}

export async function resolveQuoteImageFileTokens(
  images: Array<Record<string, unknown>>,
  readAsset: (assetId: string) => Promise<{ buffer: Buffer; contentType: string; filename: string } | null>,
  upload: (image: BaseImage) => Promise<string>,
) {
  const next: Array<Record<string, unknown>> = []
  const tokens: string[] = []
  for (const image of images) {
    let token = text(image.file_token)
    const assetId = text(image.asset_id)
    if (!token && assetId) {
      const local = await readAsset(assetId)
      if (!local) throw new Error('quote_image_asset_missing')
      token = await upload({
        filename: local.filename || text(image.name) || 'image.png',
        mimetype: local.contentType || 'image/png',
        buffer: local.buffer,
      })
    }
    if (!token) throw new Error('quote_image_token_missing')
    tokens.push(token)
    next.push({ ...image, file_token: token })
  }
  return { images: next, tokens }
}

async function applyQuoteImages(
  client: QueryClient,
  config: AppConfig,
  input: {
    quoteId: string
    actorId: string | null
    actingAsRole?: string | null
    field: '产品图片' | 'CAD图'
    keepIds: string[]
    files: BaseImage[]
    insertAt: number[]
  },
) {
  validateQuoteImageUploads(input.files)
  const locked = await client.query<{ payload: unknown; version: number | string }>(
    'SELECT payload, version FROM quotes WHERE id = $1 AND deleted_at IS NULL FOR UPDATE',
    [input.quoteId],
  )
  if (!locked.rowCount) throw new Error('quote_not_found')
  const payload = parseQuotePayload(locked.rows[0]!.payload)
  const fields = { ...quotePayloadFields(payload) }
  const current = normalizeQuoteImageMetadata(fields[input.field])
  const writtenFiles: string[] = []
  const newMetas: Array<Record<string, unknown>> = []
  try {
    for (const image of input.files) {
      const assetId = crypto.randomUUID()
      const sha256 = crypto.createHash('sha256').update(image.buffer).digest('hex')
      const safeName = (image.filename || 'image.bin').replace(/[^\w.-]+/g, '_')
      const storagePath = path.posix.join('quote-assets', input.quoteId, `${assetId}-${safeName}`)
      const absolutePath = path.resolve(config.BUSINESS_DATA_DIR, storagePath)
      await fs.mkdir(path.dirname(absolutePath), { recursive: true })
      await fs.writeFile(absolutePath, image.buffer)
      writtenFiles.push(absolutePath)
      await client.query(
        `INSERT INTO file_assets (id, storage_path, original_name, content_type, byte_size, sha256, access_scope)
         VALUES ($1, $2, $3, $4, $5, $6, 'quote')`,
        [assetId, storagePath, image.filename || safeName, image.mimetype, image.buffer.byteLength, sha256],
      )
      newMetas.push({ asset_id: assetId, name: image.filename || safeName, content_type: image.mimetype })
    }
    const nextImages = assembleQuoteImages(current, input.keepIds, newMetas, input.insertAt)
    const keptAssetIds = new Set(nextImages.map((image) => text(image.asset_id)).filter(Boolean))
    for (const image of current) {
      const assetId = text(image.asset_id)
      if (!assetId || keptAssetIds.has(assetId)) continue
      await client.query(
        'UPDATE file_assets SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL',
        [assetId],
      )
    }
    const version = Number(locked.rows[0]!.version ?? 1) + 1
    fields[input.field] = nextImages
    fields.本地版本 = version
    payload.fields = fields
    await client.query(
      `UPDATE quotes SET payload = $2, version = $3, updated_at = now(), sync_status = 'pending' WHERE id = $1 AND deleted_at IS NULL`,
      [input.quoteId, payload, version],
    )
    await client.query('INSERT INTO quote_snapshots (quote_id, version, payload) VALUES ($1, $2, $3)', [input.quoteId, version, payload])
    const before = current.map((image) => quoteImageIdentity(image)).filter(Boolean)
    const after = nextImages.map((image) => quoteImageIdentity(image)).filter(Boolean)
    await client.query(
      `INSERT INTO audit_logs (id, actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
       VALUES (gen_random_uuid(), $1, $2, $3, 'quote', $4, $5, $6, 'web')`,
      [input.actorId, input.actingAsRole ?? null, input.field === '产品图片' ? 'quote.images.update' : 'quote.cad_images.update', input.quoteId, { [input.field]: before }, { [input.field]: after, version }],
    )
    await insertQuoteSaveRecord(client, {
      quoteId: input.quoteId,
      actorId: input.actorId,
      action: input.field === '产品图片' ? 'quote.images.save' : 'quote.cad_images.save',
      version,
      beforeValue: { [input.field]: before },
      afterValue: { [input.field]: after },
    })
    await enqueueQuoteProductUpdate(client, {
      quoteId: input.quoteId,
      version,
      ...(input.field === '产品图片' ? { syncProductImages: true } : { syncCadImages: true }),
    })
    return { version, images: nextImages }
  } catch (error) {
    await Promise.all(writtenFiles.map((filePath) => fs.unlink(filePath).catch(() => undefined)))
    throw error
  }
}

export async function applyQuoteProductImages(
  client: QueryClient,
  config: AppConfig,
  input: Omit<Parameters<typeof applyQuoteImages>[2], 'field'>,
) {
  return applyQuoteImages(client, config, { ...input, field: '产品图片' })
}

export async function applyQuoteCadImages(
  client: QueryClient,
  config: AppConfig,
  input: Omit<Parameters<typeof applyQuoteImages>[2], 'field'>,
) {
  return applyQuoteImages(client, config, { ...input, field: 'CAD图' })
}
