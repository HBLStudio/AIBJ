import type { Pool } from 'pg'
import { K_GOLD_PLAIN_CHAIN_ID_FIELD, K_GOLD_PLAIN_CHAIN_TABLE, REFERENCE_COMPONENTS, STONE_TABLE, referenceColumnOrderFor, referenceDisplayFieldsFor, referenceDisplayFieldsForTable, type ReferenceComponentConfig } from '../../shared/reference-config.js'
import { loadStoneShapeCatalogMap, overlayStoneRecordImages } from './stone-shape-catalog.js'
import type { ReferenceFilterFieldType } from '../../shared/reference-field-types.js'
import { isDetailGroupAllowed } from '../../shared/detail-rules.js'
import { findReferenceImageAssets } from './quote-reference-images.js'
import { referenceCascadeFilter, referenceColumnFilters, referenceFieldFilter, referenceMaterialFilter, referenceSearchFilter, referenceSortExpression, referenceStyleFilter, type ReferenceColumnFilter as ReferenceFilterColumn } from './quote-reference-filters.js'
import { referenceTableFilterFields } from './quote-reference-filter-fields.js'
import { parseRecognition, recognitionItems, referenceDisplayFields, referenceFields } from './quote-reference-recognition.js'

export { referenceImageToken } from './quote-reference-images.js'
export { formatReferenceRecord, resolveInitialPricingRows, resolveInitialWeightRows, resolveRecognitionDetails } from './quote-reference-recognition.js'
export type { ResolvedRecognitionDetail } from './quote-reference-recognition.js'

export type ResolvedReferenceTable = {
  category: string
  records: Array<{
    businessId: string
    fields: Array<{ label: string; value: string }>
    images: Array<{ label: string; url: string; name: string }>
    columnOrder?: readonly string[]
  }>
  missingIds: string[]
}

export type ReferenceTablePage = {
  category: string
  records: ResolvedReferenceTable['records']
  missingIds: string[]
  page: number
  pageSize: number
  total: number
  columns: string[]
  availableColumns: string[]
  filterFields: Array<{ label: string; type: ReferenceFilterFieldType; options: string[] }>
  hiddenColumns: string[]
}

export type ReferenceColumnFilter = ReferenceFilterColumn

const REFERENCE_KEY_ALIASES: Record<string, string> = {
  '链条电镀费明细': '链条电镀费',
  '倒模电镀费明细': '倒模电镀费',
  '焊接费明细': '焊接费',
  '利润明细': '利润',
  '其他费明细': '其他费',
  '石位链工费明细': '石位链工费',
  '镶工费明细': '镶工费',
  '版费明细': '版费',
  '执抛费明细': '执抛费',
  '胚底费明细': '胚底费',
}

export async function resolveRecognitionReferenceTable(
  pool: Pick<Pool, 'query'>,
  raw: string | null | undefined,
  key: string,
  material?: string | null,
): Promise<ResolvedReferenceTable | null> {
  const config = REFERENCE_COMPONENTS[key]
  if (!config) return null

  const recognition = parseRecognition(raw)
  const ids = recognitionItems(recognition[key]).map((item) => item.id)
  if (!ids.length) return { category: config.category, records: [], missingIds: [] }
  const materialFilter = referenceMaterialFilter(config, material, 3)

  const result = await pool.query<{ business_id: string; payload: unknown }>(
    `SELECT business_id, payload
     FROM reference_records
     WHERE category = $1
       AND business_id = ANY($2::text[])
       AND deleted_at IS NULL${materialFilter.sql}`,
    [config.category, ids, ...materialFilter.values],
  )
  const records = new Map(result.rows.map((row) => [row.business_id, row.payload]))
  const catalogs = config.category === STONE_TABLE ? await loadStoneShapeCatalogMap(pool) : new Map()
  return {
    category: config.category,
    records: ids.filter((id) => records.has(id)).map((businessId) => overlayStoneRecordImages(
      buildReferenceTableRecord(businessId, records.get(businessId), config, key, material),
      records.get(businessId),
      catalogs,
    )),
    missingIds: ids.filter((id) => !records.has(id)),
  }
}

const ACCESSORY_IMAGE_COLUMN = '图片'

function accessoryImageColumnOrder(
  category: string,
  fields: Array<{ label: string }>,
  images: Array<{ label: string }>,
) {
  if (category !== '配件表') return undefined
  return Array.from(new Set([
    ...fields.map((field) => field.label).filter((label) => label !== ACCESSORY_IMAGE_COLUMN),
    ...images.map((image) => image.label).filter((label) => label !== ACCESSORY_IMAGE_COLUMN),
    ACCESSORY_IMAGE_COLUMN,
  ]))
}

function buildReferenceTableRecord(businessId: string, payload: unknown, config: ReferenceComponentConfig, key: string, material?: string | null) {
  const images = findReferenceImageAssets(payload).map((image) => ({
    label: image.label,
    name: image.name,
    url: 'token' in image
      ? `/api/reference-records/${encodeURIComponent(config.category)}/${encodeURIComponent(businessId)}/images/${encodeURIComponent(image.token)}`
      : 'assetId' in image
        ? `/api/reference-records/${encodeURIComponent(config.category)}/${encodeURIComponent(businessId)}/images/${encodeURIComponent(image.assetId)}`
        : image.url,
  }))
  const fields = referenceDisplayFields(referenceFields(payload), config, referenceDisplayFieldsFor(key, material))
  const columnOrder = referenceColumnOrderFor(key, material) ?? accessoryImageColumnOrder(config.category, fields, images)
  return {
    businessId,
    fields,
    images,
    ...(columnOrder ? { columnOrder } : {}),
  }
}

function referenceTableColumns(records: ReferenceTablePage['records']) {
  return Array.from(new Set(records.flatMap((record) => record.columnOrder ?? [
    ...record.fields.map((field) => field.label),
    ...record.images.map((image) => image.label),
  ])))
}

function referenceListConfig(key: string): { normalizedKey: string; config: ReferenceComponentConfig } | null {
  const normalizedKey = REFERENCE_KEY_ALIASES[key] ?? key
  if (normalizedKey === K_GOLD_PLAIN_CHAIN_TABLE) {
    return {
      normalizedKey,
      config: {
        category: K_GOLD_PLAIN_CHAIN_TABLE,
        idField: K_GOLD_PLAIN_CHAIN_ID_FIELD,
        displayFields: referenceDisplayFieldsForTable(K_GOLD_PLAIN_CHAIN_TABLE),
      },
    }
  }
  const config = REFERENCE_COMPONENTS[normalizedKey]
  return config ? { normalizedKey, config } : null
}

export async function listReferenceTable(
  pool: Pick<Pool, 'query'>,
  key: string,
  requestedPage = 1,
  requestedPageSize = 50,
  material?: string | null,
  search?: string | null,
  style?: string | null,
  filterField?: string | null,
  filterValue?: string | null,
  cascadeFilters?: Array<{ field: string; value: string }>,
  columnFilters?: ReferenceColumnFilter[],
  sortField?: string | null,
  sortDirection?: 'asc' | 'desc',
): Promise<ReferenceTablePage | null> {
  const resolved = referenceListConfig(key)
  if (!resolved) return null
  const { normalizedKey, config } = resolved
  const pageSize = Math.min(100, Math.max(10, Math.floor(requestedPageSize) || 50))
  const skipStyleGate = config.category === K_GOLD_PLAIN_CHAIN_TABLE
  if (style && !skipStyleGate && !isDetailGroupAllowed(style, material, normalizedKey)) {
    return { category: config.category, records: [], missingIds: [], page: 1, pageSize, total: 0, columns: [], availableColumns: [], filterFields: [], hiddenColumns: [] }
  }
  const materialFilter = referenceMaterialFilter(config, material, 2)
  const styleFilter = referenceStyleFilter(config, style, 2 + materialFilter.values.length)
  const searchFilter = referenceSearchFilter(normalizedKey, material, search, 2 + materialFilter.values.length + styleFilter.values.length)
  const fieldStart = 2 + materialFilter.values.length + styleFilter.values.length + searchFilter.values.length
  const fieldFilter = referenceFieldFilter(normalizedKey, material, filterField, filterValue, fieldStart)
  const cascadeStart = fieldStart + fieldFilter.values.length
  const cascadeFilter = referenceCascadeFilter(normalizedKey, material, cascadeFilters, cascadeStart)
  const columnFilterStart = cascadeStart + cascadeFilter.values.length
  const columnFilter = referenceColumnFilters(normalizedKey, material, columnFilters, columnFilterStart)
  const baseFiltersSql = `${materialFilter.sql}${styleFilter.sql}${searchFilter.sql}${fieldFilter.sql}${cascadeFilter.sql}`
  const baseFilterValues = [...materialFilter.values, ...styleFilter.values, ...searchFilter.values, ...fieldFilter.values, ...cascadeFilter.values]
  const filtersSql = `${baseFiltersSql}${columnFilter.sql}`
  const filterValues = [...baseFilterValues, ...columnFilter.values]
  const totalResult = await pool.query<{ total: number }>(
    `SELECT count(*)::int AS total
     FROM reference_records
     WHERE category = $1 AND deleted_at IS NULL${filtersSql}`,
    [config.category, ...filterValues],
  )
  const total = Number(totalResult.rows[0]?.total ?? 0)
  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const page = Math.min(pageCount, Math.max(1, Math.floor(requestedPage) || 1))
  const result = await pool.query<{ business_id: string; payload: unknown }>(
    `SELECT business_id, payload
     FROM reference_records
     WHERE category = $1 AND deleted_at IS NULL${filtersSql}
     ORDER BY ${referenceSortExpression(normalizedKey, material, sortField) ?? 'business_id'} ${sortDirection === 'desc' ? 'DESC' : 'ASC'} NULLS LAST, business_id
     LIMIT $${filterValues.length + 2} OFFSET $${filterValues.length + 3}`,
    [config.category, ...filterValues, pageSize, (page - 1) * pageSize],
  )
  const catalogs = config.category === STONE_TABLE ? await loadStoneShapeCatalogMap(pool) : new Map()
  const records = result.rows.map((row) => overlayStoneRecordImages(
    buildReferenceTableRecord(row.business_id, row.payload, config, normalizedKey, material),
    row.payload,
    catalogs,
  ))
  let availableColumns = referenceTableColumns(records)
  if (!availableColumns.length && columnFilters?.length) {
    const source = await pool.query<{ business_id: string; payload: unknown }>(
      `SELECT business_id, payload
       FROM reference_records
       WHERE category = $1 AND deleted_at IS NULL${baseFiltersSql}
       ORDER BY business_id
       LIMIT 50`,
      [config.category, ...baseFilterValues],
    )
    availableColumns = referenceTableColumns(source.rows.map((row) => overlayStoneRecordImages(
      buildReferenceTableRecord(row.business_id, row.payload, config, normalizedKey, material),
      row.payload,
      catalogs,
    )))
  }
  const optionMaterialFilter = referenceMaterialFilter(config, material, 3)
  const optionStyleFilter = referenceStyleFilter(config, style, 3 + optionMaterialFilter.values.length)
  const optionSearchFilter = referenceSearchFilter(normalizedKey, material, search, 3 + optionMaterialFilter.values.length + optionStyleFilter.values.length)
  const optionFieldStart = 3 + optionMaterialFilter.values.length + optionStyleFilter.values.length + optionSearchFilter.values.length
  const optionFieldFilter = referenceFieldFilter(normalizedKey, material, filterField, filterValue, optionFieldStart)
  const optionCascadeFilter = referenceCascadeFilter(normalizedKey, material, cascadeFilters, optionFieldStart + optionFieldFilter.values.length)
  const optionFiltersSql = `${optionMaterialFilter.sql}${optionStyleFilter.sql}${optionSearchFilter.sql}${optionFieldFilter.sql}${optionCascadeFilter.sql}`
  const optionFilterValues = [...optionMaterialFilter.values, ...optionStyleFilter.values, ...optionSearchFilter.values, ...optionFieldFilter.values, ...optionCascadeFilter.values]
  const filterFields = await referenceTableFilterFields(pool, config.category, normalizedKey, material, availableColumns, optionFiltersSql, optionFilterValues, columnFilters)
  return {
    category: config.category,
    records,
    missingIds: [],
    page,
    pageSize,
    total,
    columns: availableColumns,
    availableColumns,
    filterFields,
    hiddenColumns: [],
  }
}
