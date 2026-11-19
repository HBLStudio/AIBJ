import { referenceDisplayFieldsForTable, referenceTableCanonicalColumnKeys, referenceWorkspaceImageColumns, referenceIdFieldFor, STONE_TABLE } from '../../shared/reference-config.js'
import { REFERENCE_AUDIT_COLUMNS } from '../../shared/reference-data-fields.js'
import { DATA_WORKSPACE_DUPLICATE_COLUMN } from '../../shared/reference-field-types.js'
import { STONE_SPECIFICATION_DIMENSION_FIELDS } from '../../shared/stone-specification.js'
import type { Queryable } from './reference-data-shared.js'
import type { ReferenceColumnFilter } from './reference-filters.js'
import { ReferenceDataError } from './reference-data-error.js'

export async function validateReferenceFilterFields(pool: Queryable, category: string, filters: ReferenceColumnFilter[] = []) {
  const known = new Set([
    referenceIdFieldFor(category),
    ...referenceTableCanonicalColumnKeys(category),
    ...referenceDisplayFieldsForTable(category).flatMap(field => [field.label, ...field.keys]),
    ...referenceWorkspaceImageColumns(category),
    ...REFERENCE_AUDIT_COLUMNS,
    DATA_WORKSPACE_DUPLICATE_COLUMN,
    ...(category === STONE_TABLE ? STONE_SPECIFICATION_DIMENSION_FIELDS : []),
  ])
  const unknown = [...new Set(filters.map(filter => filter.field).filter(field => !known.has(field)))]
  if (!unknown.length) return
  const result = await pool.query<{ field_key: string }>(
    `SELECT DISTINCT field.field_key FROM reference_records
     CROSS JOIN LATERAL jsonb_each(COALESCE(payload->'fields', '{}'::jsonb)) AS field(field_key, field_value)
     WHERE category = $1 AND deleted_at IS NULL AND field.field_key = ANY($2::text[])`,
    [category, unknown],
  )
  const stored = new Set(result.rows.map(row => row.field_key))
  if (unknown.some(field => !stored.has(field))) throw new ReferenceDataError('invalid_reference_column_filters', 400)
}
