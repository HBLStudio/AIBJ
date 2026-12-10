import { EXCHANGE_RATE_CATEGORY } from '../../shared/exchange-rate-workspace.js'
import { exchangeRateWorkspaceReader } from './exchange-rate-workspace.js'
import {
  DATA_WORKSPACE_TABLE_NAMES,
  isKnownReferenceTable,
  referenceIdFieldFor,
  referenceTableCanonicalColumnKeys,
  referenceWorkspaceImageColumns,
  STONE_TABLE,
  SUPPLIER_ROSTER_TABLE,
} from '../../shared/reference-config.js'
import { isStoneSpecificationDimensionField, STONE_SPECIFICATION_DIMENSION_FIELDS } from '../../shared/stone-specification.js'
import { DATA_WORKSPACE_DUPLICATE_COLUMN, DATA_WORKSPACE_DUPLICATE_MARK, isDataWorkspaceDuplicateColumn, isReferenceImageField, isReferenceNumericField } from '../../shared/reference-field-types.js'
import { withDataWorkspaceDuplicateColumn } from '../../shared/data-workspace-duplicate.js'
import { referenceDuplicateJoin } from './reference-data-duplicate.js'
import {
  orderedReferenceColumns,
  referencePayloadFields,
  withReferenceAuditColumns,
} from '../../shared/reference-data-fields.js'
import { referenceFilterKeys, type ReferenceColumnFilter } from './quote-reference-filters.js'
import { referenceTableFilterFields } from './quote-reference-filter-fields.js'
import {
  loadReferenceUserNames,
  referenceAuditSortExpression,
} from './reference-data-audit.js'
import { referenceColumnFilterSql, type ReferenceColumnFilterLogic } from './reference-column-filter-sql.js'
import { validateReferenceFilterFields } from './reference-data-filter-validation.js'
import type { ReferenceSortRule } from './reference-filters.js'
import { ReferenceDataError } from './reference-data-error.js'
import { overlayStoneListImages } from './stone-shape-catalog.js'
import { stoneSpecificationDimensionNumberSql, stoneSpecificationDimensionTextSql } from './reference-stone-specification.js'
import {
  isSupplierRosterPurchaserColumn,
  supplierRosterPurchaserNameSql,
  supplierRosterPurchaserUnionIdSql,
} from './reference-supplier-purchaser.js'
import {
  REFERENCE_RECORD_COLUMNS,
  toPublicRecord,
  toPublicRecordWithNames,
  type Queryable,
  type ReferenceRecordRow,
} from './reference-data-shared.js'
import { escapeLikePattern } from '../../shared/workspace-search.js'

export { enqueueReferenceWrite, toPublicRecord, toPublicRecordWithNames } from './reference-data-shared.js'
export { createReferenceDataRecord, deleteReferenceDataRecord, updateReferenceDataRecord } from './reference-data-write.js'
export type { ReferenceActor, ReferenceDataRecord, ReferenceRecordRow } from './reference-data-shared.js'

export { ReferenceDataError } from './reference-data-error.js'

const PAGE_SIZE_MIN = 10
const PAGE_SIZE_MAX = 500
const SEARCH_TERM_LIMIT = 8
const MAX_FILTER_FIELD = 100
const MAX_FILTER_VALUE = 240

export type ReferenceDataListQuery = {
  page?: number
  pageSize?: number
  search?: string | null
  searchScope?: string | null
  filterField?: string | null
  filterValue?: string | null
  columnFilters?: ReferenceColumnFilter[]
  columnFilterLogic?: ReferenceColumnFilterLogic
  sortRules?: ReferenceSortRule[]
  sortField?: string | null
  sortDirection?: string | null
  groupField?: string | null
  syncStatus?: string | null
  duplicateKeyFields?: string[]
}

function fail(code: string, statusCode: number): never {
  throw new ReferenceDataError(code, statusCode)
}

function requireCategory(category: string) {
  if (!isKnownReferenceTable(category)) fail('reference_table_unknown', 404)
  return category
}

const referenceFieldTextSql = (jsonExpr: string) => `CASE jsonb_typeof(${jsonExpr})
  WHEN 'string' THEN ${jsonExpr} #>> '{}'
  WHEN 'number' THEN ${jsonExpr}::text
  WHEN 'boolean' THEN ${jsonExpr}::text
  WHEN 'array' THEN COALESCE((
    SELECT string_agg(
      COALESCE(
        NULLIF(elem->>'text', ''),
        NULLIF(elem->>'name', ''),
        CASE WHEN jsonb_typeof(elem) IN ('string', 'number', 'boolean') THEN elem #>> '{}' ELSE NULL END
      ),
      ' '
    )
    FROM jsonb_array_elements(${jsonExpr}) AS elem
  ), '')
  WHEN 'object' THEN COALESCE(NULLIF(${jsonExpr}->>'text', ''), NULLIF(${jsonExpr}->>'name', ''), '')
  ELSE ''
END`

function searchFilter(category: string, search: string | null | undefined, searchScope: string | null | undefined, startIndex: number) {
  const terms = (search ?? '').trim().split(/\s+/).filter(Boolean).slice(0, SEARCH_TERM_LIMIT)
  if (!terms.length) return { sql: '', values: [] as unknown[], terms: [] as string[] }
  const escapedPatterns = terms.map((term) => `%${escapeLikePattern(term)}%`)
  const scope = searchScope?.trim()
  if (scope && scope !== 'all' && scope.length <= MAX_FILTER_FIELD) {
    if (isSupplierRosterPurchaserColumn(category, scope)) {
      return {
        sql: escapedPatterns.map((_, index) => {
          const param = `$${startIndex + index}`
          return `\n         AND (${supplierRosterPurchaserNameSql()} ILIKE ${param} ESCAPE '\\' OR COALESCE(${supplierRosterPurchaserUnionIdSql()}, '') ILIKE ${param} ESCAPE '\\')`
        }).join(''),
        values: escapedPatterns as unknown[],
        terms,
      }
    }
    const derivedStoneValue = category === STONE_TABLE ? stoneSpecificationDimensionTextSql(scope) : null
    if (derivedStoneValue) {
      return {
        sql: escapedPatterns.map((_, index) => `\n         AND ${derivedStoneValue} ILIKE $${startIndex + index} ESCAPE '\\'`).join(''),
        values: escapedPatterns as unknown[],
        terms,
      }
    }
    const idField = referenceIdFieldFor(category)
    const keys = referenceFilterKeys(category, null, scope)
    const idClause = scope === idField ? `COALESCE(business_id, '') ILIKE $TERM ESCAPE '\\' OR ` : ''
    return {
      sql: escapedPatterns.map((_, index) => {
        const param = `$${startIndex + index + 1}`
        return `\n         AND (${idClause.replace('$TERM', param)}EXISTS (SELECT 1 FROM unnest($${startIndex}::text[]) AS reference_field(field_key) WHERE ${referenceFieldTextSql(`COALESCE(payload->'fields'->reference_field.field_key, 'null'::jsonb)`)} ILIKE ${param} ESCAPE '\\'))`
      }).join(''),
      values: [keys, ...escapedPatterns] as unknown[],
      terms,
    }
  }
  const supplierPurchaserSearchClause = (param: string) => category === SUPPLIER_ROSTER_TABLE
    ? ` OR ${supplierRosterPurchaserNameSql()} ILIKE ${param} ESCAPE '\\'`
    : ''
  return {
    sql: escapedPatterns.map((_, index) => {
      const param = `$${startIndex + index}`
      return `\n         AND (COALESCE(business_id, '') ILIKE ${param} ESCAPE '\\'${supplierPurchaserSearchClause(param)} OR EXISTS (SELECT 1 FROM jsonb_each(COALESCE(payload->'fields', '{}'::jsonb)) AS reference_field(field_key, field_value) WHERE reference_field.field_key NOT IN ('本地版本', '报价ID', '自动编号', '汇总', '分类汇总') AND reference_field.field_key NOT ILIKE '%候选%' AND reference_field.field_key NOT LIKE 'AI%' AND reference_field.field_key NOT ILIKE '%图片%' AND reference_field.field_key NOT ILIKE '%image%' AND reference_field.field_key NOT ILIKE '%附件%' AND reference_field.field_key NOT ILIKE '%attachment%' AND ${referenceFieldTextSql(`COALESCE(reference_field.field_value, 'null'::jsonb)`)} ILIKE ${param} ESCAPE '\\'))`
    }).join(''),
    values: escapedPatterns as unknown[],
    terms,
  }
}

function fieldContainsFilter(category: string, field: string | null | undefined, value: string | null | undefined, startIndex: number) {
  const label = field?.trim()
  const query = value?.trim()
  if (!label || !query || label.length > MAX_FILTER_FIELD || query.length > MAX_FILTER_VALUE) return { sql: '', values: [] as unknown[] }
  const escaped = `%${escapeLikePattern(query)}%`
  if (isSupplierRosterPurchaserColumn(category, label)) {
    return {
      sql: `\n         AND (${supplierRosterPurchaserNameSql()} ILIKE $${startIndex} ESCAPE '\\' OR COALESCE(${supplierRosterPurchaserUnionIdSql()}, '') ILIKE $${startIndex} ESCAPE '\\')`,
      values: [escaped] as unknown[],
    }
  }
  const derivedStoneValue = category === STONE_TABLE ? stoneSpecificationDimensionTextSql(label) : null
  if (derivedStoneValue) {
    return {
      sql: `\n         AND ${derivedStoneValue} ILIKE $${startIndex} ESCAPE '\\'`,
      values: [escaped] as unknown[],
    }
  }
  const keys = referenceFilterKeys(category, null, label)
  return {
    sql: `\n         AND EXISTS (SELECT 1 FROM unnest($${startIndex}::text[]) AS reference_field(field_key) WHERE ${referenceFieldTextSql(`COALESCE(payload->'fields'->reference_field.field_key, 'null'::jsonb)`)} ILIKE $${startIndex + 1} ESCAPE '\\')`,
    values: [keys, escaped] as unknown[],
  }
}

function syncStatusSql(status: string | null | undefined) {
  if (status === 'pending') return `\n         AND sync_status = 'pending' AND last_sync_error IS NULL`
  if (status === 'failed') return `\n         AND last_sync_error IS NOT NULL`
  return ''
}

function fieldOrderExpression(
  category: string,
  field: string | null | undefined,
  sortDirection: string | null | undefined,
  startIndex: number,
  duplicateSortSql?: string | null,
) {
  const label = field?.trim()
  if (!label || label.length > MAX_FILTER_FIELD || isReferenceImageField(label)) return null
  const direction = sortDirection === 'desc' ? 'DESC' : 'ASC'
  const stoneDimension = category === STONE_TABLE ? stoneSpecificationDimensionNumberSql(label) : null
  if (stoneDimension) return { sql: `${stoneDimension} ${direction} NULLS LAST`, values: [] as unknown[] }
  if (isDataWorkspaceDuplicateColumn(label)) {
    return { sql: `${duplicateSortSql ?? 'FALSE'} ${direction} NULLS LAST`, values: [] as unknown[] }
  }
  const auditSort = referenceAuditSortExpression(label, sortDirection)
  if (auditSort) return { sql: auditSort, values: [] as unknown[] }
  if (isSupplierRosterPurchaserColumn(category, label)) {
    return { sql: `NULLIF(${supplierRosterPurchaserNameSql()}, '') ${direction} NULLS LAST`, values: [] as unknown[] }
  }
  if (isReferenceNumericField(label)) {
    return {
      sql: `CASE WHEN NULLIF(regexp_replace(payload->'fields'->>$${startIndex}, '[^0-9.-]', '', 'g'), '') ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN NULLIF(regexp_replace(payload->'fields'->>$${startIndex}, '[^0-9.-]', '', 'g'), '')::numeric END ${direction} NULLS LAST`,
      values: [label] as unknown[],
    }
  }
  return {
    sql: `NULLIF(payload->'fields'->>$${startIndex}, '') ${direction} NULLS LAST`,
    values: [label] as unknown[],
  }
}

function listOrderClause(
  category: string,
  query: Pick<ReferenceDataListQuery, 'search' | 'groupField' | 'sortField' | 'sortDirection' | 'sortRules' | 'duplicateKeyFields'>,
  startIndex: number,
  duplicateSortSql?: string | null,
) {
  const parts: string[] = []
  const values: unknown[] = []
  const push = (field: string | null | undefined, direction: string | null | undefined) => {
    const expression = fieldOrderExpression(category, field, direction, startIndex + values.length, duplicateSortSql)
    if (!expression) return
    parts.push(expression.sql)
    values.push(...expression.values)
  }
  const userSorts = query.sortRules !== undefined
    ? query.sortRules
    : query.sortField?.trim()
      ? [{ field: query.sortField.trim(), direction: query.sortDirection === 'asc' ? 'asc' as const : 'desc' as const }]
      : []
  const sortFields = new Set(userSorts.map((rule) => rule.field.trim()))
  const duplicateFields = [...new Set((query.duplicateKeyFields ?? []).map((field) => field.trim()).filter(Boolean))]
  if (duplicateFields.length) {
    for (const field of duplicateFields) {
      if (!sortFields.has(field)) push(field, 'asc')
    }
  } else {
    const groupField = query.groupField?.trim() ?? ''
    if (groupField && !sortFields.has(groupField)) push(groupField, 'asc')
  }
  for (const rule of userSorts) push(rule.field, rule.direction)
  const primarySearch = !userSorts.length && !duplicateFields.length && !query.groupField?.trim()
    ? (query.search ?? '').trim().split(/\s+/).filter(Boolean)[0]
    : undefined
  if (primarySearch) {
    const exactIndex = startIndex + values.length
    const prefixIndex = exactIndex + 1
    const containsIndex = exactIndex + 2
    const escaped = escapeLikePattern(primarySearch)
    values.push(primarySearch.toLocaleLowerCase(), `${escaped}%`, `%${escaped}%`)
    parts.push(`CASE WHEN LOWER(COALESCE(business_id, '')) = $${exactIndex} THEN 0 WHEN COALESCE(business_id, '') ILIKE $${prefixIndex} ESCAPE '\\' THEN 1 WHEN COALESCE(business_id, '') ILIKE $${containsIndex} ESCAPE '\\' THEN 2 ELSE 3 END ASC`)
  }
  parts.push(category === EXCHANGE_RATE_CATEGORY ? 'business_id DESC NULLS LAST, id' : 'business_id NULLS LAST, id')
  return { sql: parts.join(', '), values }
}

function workspaceColumnNames(category: string, fieldNames: Iterable<string>) {
  const availableNames = [
    referenceIdFieldFor(category),
    ...referenceTableCanonicalColumnKeys(category),
    ...referenceWorkspaceImageColumns(category),
    ...(category === STONE_TABLE ? STONE_SPECIFICATION_DIMENSION_FIELDS : []),
    ...fieldNames,
  ]
  const ordered = orderedReferenceColumns(category, availableNames)
  if (category === STONE_TABLE) {
    const specificationIndex = ordered.indexOf('石头规格')
    if (specificationIndex >= 0) {
      const withoutDimensions = ordered.filter((name) => !isStoneSpecificationDimensionField(name))
      const insertAt = Math.min(specificationIndex + 1, withoutDimensions.length)
      withoutDimensions.splice(insertAt, 0, ...STONE_SPECIFICATION_DIMENSION_FIELDS)
      return withDataWorkspaceDuplicateColumn(category, withReferenceAuditColumns(withoutDimensions))
    }
  }
  return withDataWorkspaceDuplicateColumn(category, withReferenceAuditColumns(ordered))
}

export async function listReferenceDataTables(pool: Queryable) {
  const result = await pool.query<{ category: string; total: number; pending: number }>(
    `SELECT category, count(*)::int AS total, count(*) FILTER (WHERE sync_status = 'pending')::int AS pending
       FROM reference_records
      WHERE deleted_at IS NULL AND category = ANY($1::text[])
      GROUP BY category
      UNION ALL
      SELECT '汇率维护', count(DISTINCT effective_month)::int, 0 FROM currency_exchange_rates`,
    [DATA_WORKSPACE_TABLE_NAMES],
  )
  const counts = new Map(result.rows.map((row) => [row.category, row]))
  return DATA_WORKSPACE_TABLE_NAMES.map((category) => ({
    category,
    total: counts.get(category)?.total ?? 0,
    pending: category === SUPPLIER_ROSTER_TABLE ? 0 : counts.get(category)?.pending ?? 0,
    idField: referenceIdFieldFor(category),
  }))
}

export async function listReferenceDataRecords(
  pool: Queryable,
  category: string,
  query: ReferenceDataListQuery = {},
) {
  requireCategory(category)
  const pageSize = Math.min(PAGE_SIZE_MAX, Math.max(PAGE_SIZE_MIN, Math.floor(query.pageSize ?? 50) || 50))
  if (category === EXCHANGE_RATE_CATEGORY) pool = exchangeRateWorkspaceReader(pool)
  await validateReferenceFilterFields(pool, category, query.columnFilters)
  const search = searchFilter(category, query.search, query.searchScope, 2)
  const fieldFilter = fieldContainsFilter(category, query.filterField, query.filterValue, 2 + search.values.length)
  const duplicate = referenceDuplicateJoin(category, query.duplicateKeyFields ?? [])
  const columnFilter = referenceColumnFilterSql(
    category,
    null,
    query.columnFilters,
    2 + search.values.length + fieldFilter.values.length,
    duplicate.isDuplicateSql,
    query.columnFilterLogic ?? 'and',
  )
  const syncSql = category === SUPPLIER_ROSTER_TABLE ? '' : syncStatusSql(query.syncStatus)
  const filterSql = `${search.sql}${fieldFilter.sql}${columnFilter.sql}${syncSql}`
  const filterValues = [...search.values, ...fieldFilter.values, ...columnFilter.values]
  const sort = listOrderClause(category, query, 2 + filterValues.length, duplicate.cte ? duplicate.isDuplicateSql : null)
  const fromSql = `FROM reference_records
      ${duplicate.join}
      WHERE category = $1 AND deleted_at IS NULL${filterSql}`
  const totalResult = await pool.query<{ total: number }>(
    `${duplicate.cte}SELECT count(*)::int AS total
       ${fromSql}`,
    [category, ...filterValues],
  )
  const total = Number(totalResult.rows[0]?.total ?? 0)
  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const page = Math.min(pageCount, Math.max(1, Math.floor(query.page ?? 1) || 1))
  const markSql = duplicate.cte
    ? `, CASE WHEN ${duplicate.isDuplicateSql} THEN '${DATA_WORKSPACE_DUPLICATE_MARK}' ELSE '' END AS duplicate_mark`
    : `, '' AS duplicate_mark`
  const result = await pool.query<ReferenceRecordRow & { duplicate_mark?: string | null }>(
    `${duplicate.cte}SELECT ${REFERENCE_RECORD_COLUMNS}${markSql}
       ${fromSql}
      ORDER BY ${sort.sql}
      LIMIT $${filterValues.length + sort.values.length + 2} OFFSET $${filterValues.length + sort.values.length + 3}`,
    [category, ...filterValues, ...sort.values, pageSize, (page - 1) * pageSize],
  )
  const names = await loadReferenceUserNames(pool, result.rows.flatMap((row) => [row.created_by_union_id, row.updated_by_union_id]))
  const records = await overlayStoneListImages(
    pool,
    category,
    result.rows.map((row) => {
      const record = toPublicRecord(row, names)
      const values: Record<string, string> = { ...record.values }
      values[DATA_WORKSPACE_DUPLICATE_COLUMN] = row.duplicate_mark === DATA_WORKSPACE_DUPLICATE_MARK ? DATA_WORKSPACE_DUPLICATE_MARK : ''
      return { ...record, values }
    }),
    result.rows.map((row) => row.payload),
  )
  const schema = await pool.query<{ payload: unknown }>(
    `SELECT payload FROM reference_records WHERE category = $1 AND deleted_at IS NULL ORDER BY updated_at DESC NULLS LAST LIMIT 50`,
    [category],
  )
  const columns = workspaceColumnNames(category, [
    ...records.flatMap((record) => Object.keys(record.values)),
    ...schema.rows.flatMap((row) => Object.keys(referencePayloadFields(row.payload))),
  ])
  // Candidate queries reserve $2 for field keys. Reuse the complete list scope,
  // including OR grouping and duplicate joins, with remaining binds shifted once.
  const optionScopeSql = `\n AND reference_records.id IN (${duplicate.cte}SELECT id ${fromSql})`
    .replace(/\$(\d+)/g, (_, index: string) => `$${Number(index) > 1 ? Number(index) + 1 : 1}`)
  const filterFields = page === 1
    ? await referenceTableFilterFields(
      pool,
      category,
      category,
      null,
      columns,
      optionScopeSql,
      filterValues,
    )
    : []
  return {
    category,
    idField: referenceIdFieldFor(category),
    records,
    columns,
    filterFields,
    page,
    pageSize,
    total,
    hasMore: page * pageSize < total,
  }
}

export async function listReferenceDuplicateIds(pool: Queryable, category: string, fields: string[]) {
  requireCategory(category)
  if (category === EXCHANGE_RATE_CATEGORY) pool = exchangeRateWorkspaceReader(pool)
  const duplicate = referenceDuplicateJoin(category, fields)
  if (!duplicate.cte) return { ids: [] as string[] }
  const result = await pool.query<{ id: string }>(
    `${duplicate.cte}SELECT id
       FROM reference_records
       ${duplicate.join}
      WHERE category = $1 AND deleted_at IS NULL
        AND ${duplicate.isDuplicateSql}`,
    [category],
  )
  return { ids: result.rows.map((row) => row.id) }
}

export async function getReferenceDataRecord(pool: Queryable, category: string, id: string) {
  requireCategory(category)
  if (category === EXCHANGE_RATE_CATEGORY) pool = exchangeRateWorkspaceReader(pool)
  const result = await pool.query<ReferenceRecordRow>(
    `SELECT ${REFERENCE_RECORD_COLUMNS}
       FROM reference_records
      WHERE id = $1 AND category = $2 AND deleted_at IS NULL`,
    [id, category],
  )
  const row = result.rows[0]
  if (!row) fail('reference_record_not_found', 404)
  const [record] = await overlayStoneListImages(pool, category, [await toPublicRecordWithNames(pool, row)], [row.payload])
  const schemaSource = await pool.query<{ payload: unknown }>(
    `SELECT payload FROM reference_records WHERE category = $1 AND deleted_at IS NULL ORDER BY updated_at DESC NULLS LAST LIMIT 50`,
    [category],
  )
  const extraNames = schemaSource.rows.flatMap((item) => Object.keys(referencePayloadFields(item.payload)))
  return { record: record!, columns: workspaceColumnNames(category, [...Object.keys(record!.values), ...extraNames]) }
}
