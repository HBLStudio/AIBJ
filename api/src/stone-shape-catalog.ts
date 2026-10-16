import type { Pool } from 'pg'
import { STONE_SHAPE_CATALOG_TABLE, STONE_TABLE, referenceIdFieldFor } from '../../shared/reference-config.js'
import { formatReferenceBusinessId } from '../../shared/reference-ids.js'
import { referencePayloadFields, scalarReferenceValue } from '../../shared/reference-data-fields.js'
import {
  hasCustomStoneImages,
  overlayStoneCatalogImages,
  stoneShapePair,
  stoneShapePairKey,
} from '../../shared/stone-shape-catalog.js'
import {
  findReferenceImageAssets,
  findReferenceImageDownload,
  firstReferenceImageDownload,
  isReferenceAssetId,
  publicReferenceImageId,
  publicReferenceImageKey,
  type ReferenceImageDownload,
} from './quote-reference-images.js'
import { ReferenceDataError } from './reference-data-error.js'

type Queryable = { query: Pool['query'] }
type CatalogRow = { business_id: string; payload: unknown }

export type StoneShapeCatalogEntry = {
  businessId: string
  payload: unknown
  fields: Record<string, unknown>
}

function fail(code: string, statusCode: number): never {
  throw new ReferenceDataError(code, statusCode)
}

export function referenceImageProxyUrl(category: string, businessId: string, key: string) {
  return `/api/reference-records/${encodeURIComponent(category)}/${encodeURIComponent(businessId)}/images/${encodeURIComponent(key)}`
}

export function publicReferenceImages(category: string, businessId: string, payload: unknown) {
  return findReferenceImageAssets(payload).map((image) => {
    const key = publicReferenceImageKey(image)
    const id = publicReferenceImageId(image)
    return {
      ...(id ? { id } : {}),
      label: image.label,
      name: image.name,
      url: key ? referenceImageProxyUrl(category, businessId, key) : 'url' in image ? image.url : '',
    }
  })
}

export function assertStoneShapePairFields(category: string, fields: Record<string, unknown>) {
  if (category !== STONE_SHAPE_CATALOG_TABLE) return
  const pair = stoneShapePair(fields)
  if (!pair.material || !pair.shape) fail('reference_shape_pair_required', 400)
}

export async function loadStoneShapeCatalogMap(pool: Queryable) {
  const result = await pool.query<CatalogRow>(
    `SELECT business_id, payload
       FROM reference_records
      WHERE category = $1 AND deleted_at IS NULL`,
    [STONE_SHAPE_CATALOG_TABLE],
  )
  const catalogs = new Map<string, StoneShapeCatalogEntry>()
  for (const row of result.rows) {
    const fields = referencePayloadFields(row.payload)
    const key = stoneShapePairKey(fields)
    if (!key) continue
    catalogs.set(key, { businessId: row.business_id, payload: row.payload, fields })
  }
  return catalogs
}

export function overlayStoneRecordImages<T extends { images: Array<{ id?: string; label: string; name: string; url: string }> }>(
  record: T,
  payload: unknown,
  catalogs: Map<string, StoneShapeCatalogEntry>,
) {
  const fields = referencePayloadFields(payload)
  if (hasCustomStoneImages(fields)) return record
  const catalog = catalogs.get(stoneShapePairKey(fields))
  if (!catalog) return record
  return {
    ...record,
    images: publicReferenceImages(STONE_SHAPE_CATALOG_TABLE, catalog.businessId, catalog.payload),
  }
}

export function currentReferenceImageUrl(
  category: string,
  businessId: string,
  payload: unknown,
  catalogs: Map<string, StoneShapeCatalogEntry>,
) {
  return overlayStoneRecordImages(
    { images: publicReferenceImages(category, businessId, payload) },
    payload,
    catalogs,
  ).images[0]?.url
}

export type ResolvedReferenceImage = {
  category: string
  businessId: string
  download: ReferenceImageDownload
}

export async function resolveReferenceImageDownload(
  pool: Queryable,
  category: string,
  businessId: string,
  fileToken: string,
): Promise<ResolvedReferenceImage | null> {
  const reference = await pool.query<{ payload: unknown }>(
    `SELECT payload
       FROM reference_records
      WHERE category = $1 AND business_id = $2 AND deleted_at IS NULL`,
    [category, businessId],
  )
  const row = reference.rows[0]
  if (!row) return null
  const direct = findReferenceImageDownload(row.payload, fileToken)
  if (direct) return { category, businessId, download: direct }

  if (category === STONE_TABLE) {
    const fields = referencePayloadFields(row.payload)
    if (!hasCustomStoneImages(fields)) {
      const pair = stoneShapePair(fields)
      if (pair.material && pair.shape) {
        const catalog = await findStoneShapeCatalogByPair(pool, pair.material, pair.shape)
        const catalogDownload = catalog
          ? findReferenceImageDownload(catalog.payload, fileToken) ?? firstReferenceImageDownload(catalog.payload)
          : null
        if (catalog && catalogDownload) {
          return { category: STONE_SHAPE_CATALOG_TABLE, businessId: catalog.businessId, download: catalogDownload }
        }
      }
    }
  }

  if (isReferenceAssetId(fileToken)) return null
  const first = firstReferenceImageDownload(row.payload)
  return first ? { category, businessId, download: first } : null
}

export async function overlayStoneListImages<T extends { images: Array<{ id?: string; label: string; name: string; url: string }> }>(
  pool: Queryable,
  category: string,
  records: T[],
  payloads: unknown[],
) {
  if (category !== STONE_TABLE || !records.length) return records
  const catalogs = await loadStoneShapeCatalogMap(pool)
  return records.map((record, index) => overlayStoneRecordImages(record, payloads[index], catalogs))
}

export async function findStoneShapeCatalogByPair(
  client: Queryable,
  material: string,
  shape: string,
) {
  const result = await client.query<CatalogRow>(
    `SELECT business_id, payload
       FROM reference_records
      WHERE category = $1 AND deleted_at IS NULL
        AND COALESCE(payload #>> '{fields,石头材质,0}', payload #>> '{fields,石头材质}') = $2
        AND COALESCE(payload #>> '{fields,石头形状,0}', payload #>> '{fields,石头形状}') = $3
      LIMIT 1`,
    [STONE_SHAPE_CATALOG_TABLE, material, shape],
  )
  const row = result.rows[0]
  if (!row) return null
  return { businessId: row.business_id, payload: row.payload, fields: referencePayloadFields(row.payload) }
}

async function allocateCatalogBusinessId(client: Queryable) {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`reference-auto:${STONE_SHAPE_CATALOG_TABLE}`])
  const result = await client.query<{ max_auto: number }>(
    `SELECT COALESCE(MAX(
        CASE
          WHEN COALESCE(payload #>> '{fields,自动编号}', '') ~ '^[0-9]+$'
            THEN (payload #>> '{fields,自动编号}')::int
          ELSE COALESCE(NULLIF(substring(COALESCE(business_id, '') FROM '\\d+$'), '')::int, 0)
        END
      ), 0)::int AS max_auto
       FROM reference_records
      WHERE category = $1`,
    [STONE_SHAPE_CATALOG_TABLE],
  )
  let autoNumber = Number(result.rows[0]?.max_auto ?? 0) + 1
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const businessId = formatReferenceBusinessId(STONE_SHAPE_CATALOG_TABLE, autoNumber)
    const duplicate = await client.query(
      `SELECT 1 FROM reference_records WHERE category = $1 AND business_id = $2 AND deleted_at IS NULL LIMIT 1`,
      [STONE_SHAPE_CATALOG_TABLE, businessId],
    )
    if (!duplicate.rowCount) return { autoNumber, businessId }
    autoNumber += 1
  }
  fail('reference_business_id_duplicate', 409)
}

export async function ensureStoneShapeCatalog(
  client: Queryable,
  fields: Record<string, unknown>,
  actorUnionId?: string | null,
) {
  const pair = stoneShapePair(fields)
  if (!pair.material || !pair.shape) return null
  const existing = await findStoneShapeCatalogByPair(client, pair.material, pair.shape)
  if (existing) return existing
  const allocated = await allocateCatalogBusinessId(client)
  const idField = referenceIdFieldFor(STONE_SHAPE_CATALOG_TABLE)
  const catalogFields = {
    [idField]: allocated.businessId,
    自动编号: allocated.autoNumber,
    石头材质: [pair.material],
    石头形状: [pair.shape],
    图片: [],
  }
  const payload = { source: {}, fields: catalogFields }
  try {
    await client.query(
      `INSERT INTO reference_records (
         category, business_id, feishu_record_id, source_version, payload,
         sync_status, last_sync_error, synced_at, deleted_at,
         created_at, created_by_union_id, updated_at, updated_by_union_id
       )
       VALUES ($1, $2, NULL, 1, $3::jsonb, 'synced', NULL, now(), NULL, now(), $4, now(), $4)`,
      [STONE_SHAPE_CATALOG_TABLE, allocated.businessId, JSON.stringify(payload), actorUnionId ?? null],
    )
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && (error as { code?: string }).code === '23505') {
      return findStoneShapeCatalogByPair(client, pair.material, pair.shape)
    }
    throw error
  }
  return { businessId: allocated.businessId, payload, fields: catalogFields }
}

export async function loadGenericStoneImages(client: Queryable, fields: Record<string, unknown>) {
  const pair = stoneShapePair(fields)
  if (!pair.material || !pair.shape) return []
  const catalog = await findStoneShapeCatalogByPair(client, pair.material, pair.shape)
  if (!catalog) return []
  const images = overlayStoneCatalogImages({ 图片: [] }, catalog.fields)
  return Array.isArray(images) ? images.filter((item) => item && typeof item === 'object' && !Array.isArray(item)) as Array<Record<string, unknown>> : []
}

export function catalogPairValue(fields: Record<string, unknown>, name: '石头材质' | '石头形状') {
  return scalarReferenceValue(fields[name])
}
