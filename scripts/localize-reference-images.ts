import '../shared/load-env.js'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Client } from 'pg'
import { loadConfig } from '../shared/config.js'
import { REFERENCE_TABLE_NAMES, STONE_SHAPE_CATALOG_TABLE, STONE_TABLE } from '../shared/reference-config.js'
import { parseBaseRecordListResponse, parseBaseTableListResponse } from '../shared/base-cli.js'
import { runLarkCli } from '../shared/lark-cli.js'
import { parseBaseRecord } from '../api/src/feishu-base.js'
import { downloadQuoteImage } from '../api/src/feishu-base.js'
import { readCachedFeishuMediaIfPresent } from '../api/src/feishu-media-cache.js'
import { readResponseBufferWithLimit } from '../api/src/response-body.js'
import { MAX_IMAGE_UPLOAD_BYTES } from '../shared/upload-limits.js'
import { referencePayloadFields } from '../shared/reference-data-fields.js'
import { stoneShapePairKey } from '../shared/stone-shape-catalog.js'
import { ensureStoneShapeCatalog } from '../api/src/stone-shape-catalog.js'
import { scalarReferenceValue } from '../shared/reference-data-fields.js'
import {
  collectReferenceImageTokens,
  mostCommonImageValue,
  referenceImageIdentityList,
  referenceImageTokenKey,
  rewriteReferenceImageFields,
  rewriteReferenceImageValue,
  sameReferenceImages,
  type LocalizedAsset,
} from '../api/src/reference-image-localize.js'

const config = loadConfig()
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.')

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function extensionFor(contentType: string, name: string) {
  const fromName = path.extname(name)
  if (fromName) return fromName
  if (contentType.includes('png')) return '.png'
  if (contentType.includes('jpeg') || contentType.includes('jpg')) return '.jpg'
  if (contentType.includes('webp')) return '.webp'
  if (contentType.includes('gif')) return '.gif'
  return '.bin'
}

async function readShapeTableImages() {
  const baseToken = process.env.FEISHU_QUOTE_BASE_TOKEN
  if (!baseToken) return new Map<string, unknown>()
  try {
    const listed = parseBaseTableListResponse(await runLarkCli(
      ['base', '+table-list', '--base-token', baseToken, '--as', 'user', '--format', 'json', '--limit', '100'],
      { maxBuffer: 64 * 1024 * 1024 },
    ).then((result) => result.stdout))
    if (!listed.ok) return new Map<string, unknown>()
    const table = listed.data.tables.find((item) => item.name === '石头形状图片表')
    if (!table) return new Map<string, unknown>()
    const images = new Map<string, unknown>()
    let offset = 0
    while (true) {
      const parsed = parseBaseRecordListResponse(await runLarkCli([
        'base', '+record-list',
        '--base-token', baseToken,
        '--table-id', table.id,
        '--limit', '200',
        '--offset', String(offset),
        '--format', 'json',
        '--as', 'user',
      ], { maxBuffer: 64 * 1024 * 1024 }).then((result) => result.stdout))
      if (!parsed.ok) break
      for (let index = 0; index < parsed.data.data.length; index += 1) {
        const recordId = parsed.data.record_id_list[index]!
        const fields = Object.fromEntries(parsed.data.fields.map((name, fieldIndex) => [name, parsed.data.data[index]?.[fieldIndex] ?? null]))
        const record = parseBaseRecord({ record_id: recordId, fields })
        const shape = typeof record?.fields?.形状 === 'string' ? record.fields.形状.trim() : ''
        if (shape && record?.fields?.附件) images.set(shape, record.fields.附件)
      }
      if (!parsed.data.has_more || parsed.data.data.length === 0) break
      offset += parsed.data.data.length
    }
    return images
  } catch (error) {
    console.warn(`Skipped Feishu 石头形状图片表 pull: ${error instanceof Error ? error.message : String(error)}`)
    return new Map<string, unknown>()
  }
}

const client = new Client({ connectionString: process.env.DATABASE_URL })
await client.connect()
const tokenMap = new Map<string, LocalizedAsset>()
let downloaded = 0
let cachedHits = 0
let failed = 0
let rewritten = 0
let catalogUpdated = 0
let stonesCleared = 0

try {
  const rows = await client.query<{ id: string; category: string; payload: unknown }>(
    `SELECT id, category, payload
       FROM reference_records
      WHERE deleted_at IS NULL AND category = ANY($1::text[])`,
    [REFERENCE_TABLE_NAMES],
  )
  const pending = new Map<string, { token: string; extra?: string; name: string }>()
  for (const row of rows.rows) {
    for (const item of collectReferenceImageTokens(referencePayloadFields(row.payload))) {
      const key = referenceImageTokenKey(item.token, item.extra)
      if (!pending.has(key)) pending.set(key, item)
    }
  }

  const shapeImages = await readShapeTableImages()
  for (const value of shapeImages.values()) {
    for (const item of collectReferenceImageTokens(value, true)) {
      const key = referenceImageTokenKey(item.token, item.extra)
      if (!pending.has(key)) pending.set(key, item)
    }
  }

  console.info(`Localizing ${pending.size} unique Feishu reference image tokens.`)
  for (const item of pending.values()) {
    const key = referenceImageTokenKey(item.token, item.extra)
    let lastError: unknown
    try {
      const cached = await readCachedFeishuMediaIfPresent(config, item.token, item.extra)
      let buffer: Buffer | undefined
      let contentType = 'application/octet-stream'
      if (cached) {
        buffer = cached.buffer
        contentType = cached.contentType || contentType
        cachedHits += 1
      } else {
        for (let attempt = 1; attempt <= 6; attempt += 1) {
          try {
            const response = await downloadQuoteImage(config, item.token, item.extra)
            buffer = await readResponseBufferWithLimit(response, MAX_IMAGE_UPLOAD_BYTES)
            contentType = response.headers.get('content-type') || contentType
            lastError = undefined
            break
          } catch (error) {
            lastError = error
            await sleep(500 * attempt)
          }
        }
      }
      if (!buffer) throw lastError instanceof Error ? lastError : new Error('feishu_attachment_download_failed')
      const assetId = crypto.randomUUID()
      const filename = item.name || `image${extensionFor(contentType, item.name)}`
      const safeName = filename.replace(/[^\w.-]+/g, '_')
      const storagePath = path.posix.join('reference-assets', 'localized', `${assetId}-${safeName}`)
      const absolutePath = path.resolve(config.BUSINESS_DATA_DIR, storagePath)
      await fs.mkdir(path.dirname(absolutePath), { recursive: true })
      await fs.writeFile(absolutePath, buffer)
      const sha256 = crypto.createHash('sha256').update(buffer).digest('hex')
      await client.query(
        `INSERT INTO file_assets (id, storage_path, original_name, content_type, byte_size, sha256, access_scope)
         VALUES ($1, $2, $3, $4, $5, $6, 'reference')`,
        [assetId, storagePath, filename, contentType, buffer.byteLength, sha256],
      )
      tokenMap.set(key, { asset_id: assetId, name: filename, content_type: contentType })
      downloaded += 1
    } catch (error) {
      failed += 1
      console.warn(`Skipped 1 reference image token after retries: ${error instanceof Error ? error.message : String(error)}`)
    }
    if ((downloaded + failed) % 50 === 0) {
      console.info(`Localized ${downloaded}/${pending.size} images (${cachedHits} cache hits, ${failed} failed).`)
    }
  }

  await client.query('BEGIN')
  try {
    for (const row of rows.rows) {
      const fields = rewriteReferenceImageFields(referencePayloadFields(row.payload), tokenMap)
      const root = row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload) ? row.payload as Record<string, unknown> : {}
      const payload = { ...root, fields }
      await client.query(
        `UPDATE reference_records SET payload = $2::jsonb WHERE id = $1`,
        [row.id, JSON.stringify(payload)],
      )
      rewritten += 1
    }

    const localizedShapeImages = new Map<string, unknown>()
    for (const [shape, value] of shapeImages) {
      localizedShapeImages.set(shape, rewriteReferenceImageValue(value, tokenMap, true))
    }

    const stones = await client.query<{ id: string; payload: unknown }>(
      `SELECT id, payload FROM reference_records WHERE category = $1 AND deleted_at IS NULL`,
      [STONE_TABLE],
    )
    const byPair = new Map<string, { fields: Record<string, unknown>; images: unknown[] }>()
    for (const row of stones.rows) {
      const fields = referencePayloadFields(row.payload)
      const key = stoneShapePairKey(fields)
      if (!key) continue
      const current = byPair.get(key) ?? { fields, images: [] }
      current.images.push(fields.图片)
      byPair.set(key, current)
    }

    for (const { fields, images } of byPair.values()) {
      const catalog = await ensureStoneShapeCatalog(client, fields)
      if (!catalog) continue
      const generic = mostCommonImageValue(images)
      const fallbackShape = scalarReferenceValue(fields.石头形状)
      const nextImage = referenceImageIdentityList(generic).length
        ? generic
        : localizedShapeImages.get(fallbackShape) ?? catalog.fields.图片 ?? []
      const catalogFields = { ...catalog.fields, 图片: nextImage }
      await client.query(
        `UPDATE reference_records
            SET payload = jsonb_set(payload, '{fields}', $2::jsonb, true)
          WHERE category = $1 AND business_id = $3 AND deleted_at IS NULL`,
        [STONE_SHAPE_CATALOG_TABLE, JSON.stringify(catalogFields), catalog.businessId],
      )
      catalogUpdated += 1
    }

    const catalogs = await client.query<{ business_id: string; payload: unknown }>(
      `SELECT business_id, payload FROM reference_records WHERE category = $1 AND deleted_at IS NULL`,
      [STONE_SHAPE_CATALOG_TABLE],
    )
    const catalogByPair = new Map(catalogs.rows.map((row) => [stoneShapePairKey(referencePayloadFields(row.payload)), referencePayloadFields(row.payload)]))
    for (const row of stones.rows) {
      const fields = referencePayloadFields(row.payload)
      const catalog = catalogByPair.get(stoneShapePairKey(fields))
      if (!catalog || !sameReferenceImages(fields.图片, catalog.图片)) continue
      fields.图片 = []
      const root = row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload) ? row.payload as Record<string, unknown> : {}
      await client.query(
        `UPDATE reference_records SET payload = $2::jsonb WHERE id = $1`,
        [row.id, JSON.stringify({ ...root, fields })],
      )
      stonesCleared += 1
    }
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  }
} finally {
  await client.end()
}

console.info(JSON.stringify({
  ok: failed === 0,
  downloaded,
  cachedHits,
  failed,
  rewritten,
  catalogUpdated,
  stonesCleared,
}))
if (failed > 0) {
  throw new Error(`Localized with ${failed} failed image tokens remaining; re-run db:localize-reference-images to retry.`)
}
