import type { Pool } from 'pg'
import { isReferenceAuditField } from '../../shared/reference-data-fields.js'
import { isDataWorkspaceDuplicateColumn, referenceColumnFilterType, type ReferenceFilterFieldType } from '../../shared/reference-field-types.js'
import { loadReferenceAuditFilterFields } from './reference-data-audit.js'
import { referenceFilterKeys, type ReferenceColumnFilter } from './quote-reference-filters.js'
import { referenceColumnFilterSql, type ReferenceColumnFilterLogic } from './reference-column-filter-sql.js'
import { isSupplierRosterPurchaserColumn, supplierRosterPurchaserNameSql } from './reference-supplier-purchaser.js'

export async function referenceTableFilterFields(
  pool: Pick<Pool, 'query'>,
  category: string,
  key: string,
  material: string | null | undefined,
  columns: string[],
  filtersSql = '',
  filterValues: unknown[] = [],
  columnFilters: ReferenceColumnFilter[] = [],
  columnFilterLogic: ReferenceColumnFilterLogic = 'and',
): Promise<Array<{ label: string; type: ReferenceFilterFieldType; options: string[] }>> {
  const businessColumns = columns.filter((label) => !isReferenceAuditField(label) && !isDataWorkspaceDuplicateColumn(label))
  const fields = businessColumns.map((label) => ({
    label,
    keys: referenceFilterKeys(key, material, label),
    type: referenceColumnFilterType(label),
  }))
  const optionFields = fields.filter((field) => field.type === 'text' || field.type === 'select')
  const fieldKeys = [...new Set(optionFields.flatMap((field) => field.keys))]
  const businessFields = optionFields.length === 0
    ? fields.map((field) => ({ label: field.label, type: field.type, options: [] as string[] }))
    : await loadBusinessFilterFields(pool, category, key, material, fields, fieldKeys, filtersSql, filterValues, columnFilters, columnFilterLogic)
  const auditFields = await loadReferenceAuditFilterFields(pool, category, columns, filtersSql, filterValues, columnFilters, columnFilterLogic)
  const byLabel = new Map([...businessFields, ...auditFields].map((field) => [field.label, field]))
  return columns.flatMap((label) => {
    if (isDataWorkspaceDuplicateColumn(label)) return [{ label, type: 'image' as const, options: [] as string[] }]
    const field = byLabel.get(label)
    return field ? [field] : []
  })
}

async function loadBusinessFilterFields(
  pool: Pick<Pool, 'query'>,
  category: string,
  key: string,
  material: string | null | undefined,
  fields: Array<{ label: string; keys: readonly string[]; type: ReferenceFilterFieldType }>,
  fieldKeys: string[],
  filtersSql: string,
  filterValues: unknown[],
  columnFilters: ReferenceColumnFilter[],
  columnFilterLogic: ReferenceColumnFilterLogic,
) {
  const selectResult = fieldKeys.length ? await pool.query<{ field_key: string }>(
    `SELECT DISTINCT field.field_key
     FROM reference_records
     CROSS JOIN LATERAL jsonb_each(COALESCE(payload->'fields', '{}'::jsonb)) AS field(field_key, field_value)
     WHERE category = $1 AND deleted_at IS NULL AND field.field_key = ANY($2::text[])${filtersSql}
       AND jsonb_typeof(field.field_value) = 'array' AND jsonb_typeof(field.field_value->0) = 'string'`,
    [category, fieldKeys, ...filterValues],
  ) : { rows: [] as Array<{ field_key: string }> }
  const selectKeys = new Set(selectResult.rows.map((row) => row.field_key))
  const hasSupplierPurchaser = fields.some((field) => isSupplierRosterPurchaserColumn(category, field.label))
  if (!selectKeys.size && !hasSupplierPurchaser) {
    return fields.map((field) => ({ label: field.label, type: field.type === 'select' ? 'text' as const : field.type, options: [] as string[] }))
  }

  return Promise.all(fields.map(async (field) => {
    if (isSupplierRosterPurchaserColumn(category, field.label)) {
      const result = await pool.query<{ options: string[] | null }>(
        `SELECT array_agg(DISTINCT purchaser_name ORDER BY purchaser_name)
                FILTER (WHERE COALESCE(purchaser_name, '') <> '') AS options
           FROM (
             SELECT ${supplierRosterPurchaserNameSql()} AS purchaser_name
               FROM reference_records
              WHERE category = $1 AND deleted_at IS NULL
           ) AS roster_purchasers`,
        [category],
      )
      return { label: field.label, type: 'select' as const, options: result.rows[0]?.options ?? [] }
    }
    if (field.type === 'image' || field.type === 'number' || field.type === 'date') return { label: field.label, type: field.type, options: [] as string[] }
    if (!field.keys.some((fieldKey) => selectKeys.has(fieldKey))) return { label: field.label, type: 'text' as const, options: [] as string[] }
    const filterIndex = columnFilters.findIndex((filter) => filter.field === field.label)
    const priorFilters = filterIndex < 0 ? columnFilters : columnFilters.slice(0, filterIndex)
    const columnFilter = referenceColumnFilterSql(key, material, priorFilters, 3 + filterValues.length, null, columnFilterLogic)
    const result = await pool.query<{ options: string[] | null }>(
      `SELECT array_agg(DISTINCT option.value ORDER BY option.value) FILTER (WHERE option.value <> '') AS options
       FROM reference_records
       CROSS JOIN LATERAL jsonb_each(COALESCE(payload->'fields', '{}'::jsonb)) AS field(field_key, field_value)
       CROSS JOIN LATERAL jsonb_array_elements_text(
         CASE WHEN jsonb_typeof(field.field_value) = 'array' AND jsonb_typeof(field.field_value->0) = 'string'
              THEN field.field_value ELSE '[]'::jsonb END
       ) AS option(value)
       WHERE category = $1 AND deleted_at IS NULL AND field.field_key = ANY($2::text[])${filtersSql}${columnFilter.sql}`,
      [category, field.keys, ...filterValues, ...columnFilter.values],
    )
    return { label: field.label, type: 'select' as const, options: result.rows[0]?.options ?? [] }
  }))
}
