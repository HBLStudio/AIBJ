import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { Pool, PoolClient } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { isReferenceImageField, MAX_REFERENCE_FIELD_IMAGES } from '../../shared/reference-field-types.js'
import { referencePayloadFields } from '../../shared/reference-data-fields.js'
import type { BaseImage } from './feishu-base.js'
import {
  parseQuoteImageInsertAt,
  parseQuoteImageKeep,
  validateQuoteImageUploads,
} from './quote-image-write.js'
import { STONE_TABLE } from '../../shared/reference-config.js'
import { enqueueReferenceWrite, toPublicRecordWithNames } from './reference-data.js'
import { ReferenceDataError } from './reference-data-error.js'
import { loadGenericStoneImages, overlayStoneListImages } from './stone-shape-catalog.js'

type QueryClient = Pick<PoolClient, 'query'>

function fail(code: string, statusCode: number): never {
  throw new ReferenceDataError(code, statusCode)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function text(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : ''
}

export function referenceImageIdentity(image: Record<string, unknown>) {
  const assetId = text(image.asset_id)
  if (assetId) return `asset:${assetId}`
  for (const key of ['file_token', 'fileToken', 'attachmentToken'] as const) {
    const token = text(image[key])
    if (token) return `token:${token}`
  }
  return ''
}

export function normalizeReferenceImageField(value: unknown) {
  if (Array.isArray(value)) return value.filter(isRecord).slice(0, MAX_REFERENCE_FIELD_IMAGES)
  return isRecord(value) ? [value] : []
}

export function assembleReferenceImages(
  current: Array<Record<string, unknown>>,
  keepIds: string[],
  newImages: Array<Record<string, unknown>>,
  insertAt: number[],
) {
  const byId = new Map<string, Record<string, unknown>>()
  for (const image of current) {
    const id = referenceImageIdentity(image)
    if (id && !byId.has(id)) byId.set(id, image)
  }
  if (new Set(keepIds).size !== keepIds.length) fail('reference_images_invalid', 400)
  if (keepIds.some((id) => !byId.has(id))) fail('reference_images_invalid', 400)
  if (insertAt.length !== newImages.length) fail('reference_images_invalid', 400)
  const finalLength = keepIds.length + newImages.length
  if (finalLength > MAX_REFERENCE_FIELD_IMAGES) fail('reference_images_too_many', 400)
  if (new Set(insertAt).size !== insertAt.length) fail('reference_images_invalid', 400)
  if (insertAt.some((index) => index < 0 || index >= finalLength)) fail('reference_images_invalid', 400)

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
  if (keepCursor !== kept.length) fail('reference_images_invalid', 400)
  return slots as Array<Record<string, unknown>>
}

function payloadMeta(payload: unknown) {
  const fields = referencePayloadFields(payload)
  const root = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload as Record<string, unknown> : {}
  const source = root.source && typeof root.source === 'object' && !Array.isArray(root.source) ? root.source as Record<string, unknown> : {}
  return { fields, tableId: typeof source.table_id === 'string' ? source.table_id : null, revision: source.revision ?? null }
}

export async function readLocalReferenceAsset(
  pool: Pick<Pool, 'query'>,
  config: AppConfig,
  category: string,
  businessId: string,
  assetId: string,
) {
  const reference = await pool.query<{ payload: unknown }>(
    `SELECT payload FROM reference_records WHERE category = $1 AND business_id = $2 AND deleted_at IS NULL`,
    [category, businessId],
  )
  const row = reference.rows[0]
  if (!row) return null
  const images = Object.values(referencePayloadFields(row.payload)).flatMap((value) => normalizeReferenceImageField(value))
  if (!images.some((image) => text(image.asset_id) === assetId)) return null
  return readReferenceAssetFile(pool, config, assetId)
}

export async function readReferenceAssetFile(
  pool: Pick<Pool, 'query'>,
  config: AppConfig,
  assetId: string,
) {
  const asset = await pool.query<{ storage_path: string; content_type: string | null; original_name: string }>(
    `SELECT storage_path, content_type, original_name FROM file_assets WHERE id = $1 AND deleted_at IS NULL`,
    [assetId],
  )
  if (!asset.rowCount) return null
  const file = asset.rows[0]!
  try {
    return {
      buffer: await fs.readFile(path.resolve(config.BUSINESS_DATA_DIR, file.storage_path)),
      contentType: file.content_type || 'application/octet-stream',
      filename: file.original_name,
    }
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return null
    throw error
  }
}

function imageIdentitiesEqual(left: Array<Record<string, unknown>>, right: Array<Record<string, unknown>>) {
  if (left.length !== right.length) return false
  return left.every((image, index) => referenceImageIdentity(image) === referenceImageIdentity(right[index] ?? {}))
}

async function duplicateReferenceAsset(
  client: QueryClient,
  config: AppConfig,
  assetId: string,
  ownerRecordId: string,
  image: Record<string, unknown>,
) {
  const local = await readReferenceAssetFile(client, config, assetId)
  if (!local) fail('reference_image_asset_missing', 400)
  const nextId = crypto.randomUUID()
  const sha256 = crypto.createHash('sha256').update(local.buffer).digest('hex')
  const filename = local.filename || (typeof image.name === 'string' ? image.name : 'image.bin')
  const safeName = filename.replace(/[^\w.-]+/g, '_')
  const storagePath = path.posix.join('reference-assets', ownerRecordId, `${nextId}-${safeName}`)
  const absolutePath = path.resolve(config.BUSINESS_DATA_DIR, storagePath)
  await fs.mkdir(path.dirname(absolutePath), { recursive: true })
  await fs.writeFile(absolutePath, local.buffer)
  await client.query(
    `INSERT INTO file_assets (id, storage_path, original_name, content_type, byte_size, sha256, access_scope)
     VALUES ($1, $2, $3, $4, $5, $6, 'reference')`,
    [nextId, storagePath, filename, local.contentType, local.buffer.byteLength, sha256],
  )
  return { image: { ...image, asset_id: nextId, name: filename, content_type: local.contentType }, absolutePath }
}

async function forkInheritedStoneImages(
  client: QueryClient,
  config: AppConfig,
  ownerRecordId: string,
  images: Array<Record<string, unknown>>,
  generic: Array<Record<string, unknown>>,
  writtenFiles: string[],
) {
  const genericIds = new Set(generic.map((image) => referenceImageIdentity(image)).filter(Boolean))
  const next: Array<Record<string, unknown>> = []
  for (const image of images) {
    const identity = referenceImageIdentity(image)
    const assetId = text(image.asset_id)
    if (identity && genericIds.has(identity) && assetId) {
      const copied = await duplicateReferenceAsset(client, config, assetId, ownerRecordId, image)
      writtenFiles.push(copied.absolutePath)
      next.push(copied.image)
      continue
    }
    next.push({ ...image })
  }
  return next
}

export async function applyReferenceRecordImages(
  client: QueryClient,
  config: AppConfig,
  input: {
    category: string
    id: string
    column: string
    sourceVersion: number
    keepIds: string[]
    files: BaseImage[]
    insertAt: number[]
    actor: { userId: string | null; unionId?: string | null; actingAsRole?: string | null }
  },
) {
  if (!isReferenceImageField(input.column)) fail('reference_image_column_invalid', 400)
  try {
    validateQuoteImageUploads(input.files)
  } catch (error) {
    const code = error instanceof Error ? error.message : ''
    if (code === 'product_image_invalid' || code === 'product_image_type_invalid' || code === 'image_too_small') fail(code, 400)
    if (code === 'image_too_large' || code === 'image_total_too_large') fail(code, 413)
    throw error
  }
  const locked = await client.query<{
    id: string
    category: string
    business_id: string | null
    feishu_record_id: string | null
    source_version: number | string
    sync_status: string
    last_sync_error: string | null
    payload: unknown
  }>(
    `SELECT id, category, business_id, feishu_record_id, source_version, sync_status, last_sync_error, payload
       FROM reference_records
      WHERE id = $1 AND category = $2 AND deleted_at IS NULL
      FOR UPDATE`,
    [input.id, input.category],
  )
  const row = locked.rows[0]
  if (!row) fail('reference_record_not_found', 404)
  if (Number(row.source_version) !== input.sourceVersion) fail('reference_version_conflict', 409)
  const source = payloadMeta(row.payload)
  const current = normalizeReferenceImageField(source.fields[input.column])
  const generic = input.category === STONE_TABLE && input.column === '图片' && current.length === 0
    ? await loadGenericStoneImages(client, source.fields)
    : []
  const inheriting = current.length === 0 && generic.length > 0
  const editBase = inheriting ? generic : current
  const writtenFiles: string[] = []
  const newMetas: Array<Record<string, unknown>> = []
  try {
    for (const image of input.files) {
      const assetId = crypto.randomUUID()
      const sha256 = crypto.createHash('sha256').update(image.buffer).digest('hex')
      const safeName = (image.filename || 'image.bin').replace(/[^\w.-]+/g, '_')
      const storagePath = path.posix.join('reference-assets', input.id, `${assetId}-${safeName}`)
      const absolutePath = path.resolve(config.BUSINESS_DATA_DIR, storagePath)
      await fs.mkdir(path.dirname(absolutePath), { recursive: true })
      await fs.writeFile(absolutePath, image.buffer)
      writtenFiles.push(absolutePath)
      await client.query(
        `INSERT INTO file_assets (id, storage_path, original_name, content_type, byte_size, sha256, access_scope)
         VALUES ($1, $2, $3, $4, $5, $6, 'reference')`,
        [assetId, storagePath, image.filename || safeName, image.mimetype, image.buffer.byteLength, sha256],
      )
      newMetas.push({ asset_id: assetId, name: image.filename || safeName, content_type: image.mimetype })
    }
    let nextImages = assembleReferenceImages(editBase, input.keepIds, newMetas, input.insertAt)
    if (inheriting && (nextImages.length === 0 || (newMetas.length === 0 && imageIdentitiesEqual(nextImages, generic)))) {
      nextImages = []
    } else if (inheriting) {
      nextImages = await forkInheritedStoneImages(client, config, input.id, nextImages, generic, writtenFiles)
    }
    const keptAssetIds = new Set(nextImages.map((image) => text(image.asset_id)).filter(Boolean))
    for (const image of current) {
      const assetId = text(image.asset_id)
      if (!assetId || keptAssetIds.has(assetId)) continue
      await client.query(
        'UPDATE file_assets SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL',
        [assetId],
      )
    }
    const fields = { ...source.fields, [input.column]: nextImages }
    const payload = { source: { table_id: source.tableId, revision: source.revision }, fields }
    const updated = await client.query<{
      id: string
      category: string
      business_id: string | null
      feishu_record_id: string | null
      source_version: number | string
      sync_status: string
      last_sync_error: string | null
      payload: unknown
      created_at?: Date | string | null
      created_by_union_id?: string | null
      updated_at?: Date | string | null
      updated_by_union_id?: string | null
    }>(
      `UPDATE reference_records
          SET payload = $3::jsonb,
              source_version = source_version + 1,
              updated_at = now(),
              updated_by_union_id = $4
        WHERE id = $1 AND source_version = $2
        RETURNING id, category, business_id, feishu_record_id, source_version, sync_status, last_sync_error, payload, created_at, created_by_union_id, updated_at, updated_by_union_id`,
      [row.id, input.sourceVersion, JSON.stringify(payload), input.actor.unionId ?? null],
    )
    const next = updated.rows[0]
    if (!next) fail('reference_version_conflict', 409)
    await enqueueReferenceWrite(client, next.id, input.actor, 'reference.images.update', row.payload, payload, { writeToFeishu: false })
    const [record] = await overlayStoneListImages(client, next.category, [await toPublicRecordWithNames(client, next)], [next.payload])
    return record!
  } catch (error) {
    await Promise.all(writtenFiles.map((filePath) => fs.unlink(filePath).catch(() => undefined)))
    throw error
  }
}

export function parseReferenceImageKeep(value: unknown) {
  return parseQuoteImageKeep(value ?? '[]')
}

export function parseReferenceImageInsertAt(value: unknown, fileCount: number, keepCount: number) {
  return parseQuoteImageInsertAt(value, fileCount, keepCount)
}
