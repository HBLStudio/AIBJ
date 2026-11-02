import { referenceIdFieldFor, STONE_TABLE } from '../../shared/reference-config.js'
import { stoneSpecificationDimensionNumberSql } from './reference-stone-specification.js'
import { DATA_WORKSPACE_DUPLICATE_COLUMN, sanitizeDataWorkspaceDuplicateKeyFields } from '../../shared/data-workspace-duplicate.js'
import { referenceFilterKeys } from './quote-reference-filters.js'

export type ReferenceDuplicateKeySql = {
  sql: string
  emptySql: string
}

function qualify(table: string, column: string) {
  return table ? `${table}.${column}` : column
}

function quoteJsonKey(key: string) {
  return `'${key.replaceAll("'", "''")}'`
}

function payloadScalarSql(payload: string, quotedKey: string) {
  const ref = `${payload}->'fields'->${quotedKey}`
  const text = `${payload}->'fields'->>${quotedKey}`
  return `CASE jsonb_typeof(${ref})
    WHEN 'array' THEN COALESCE(NULLIF(BTRIM(CASE jsonb_typeof(${ref}->0)
      WHEN 'object' THEN COALESCE(${ref}->0->>'text', ${ref}->0->>'name', ${ref}->0->>'value', '')
      ELSE COALESCE(${ref}->>0, '')
    END), ''), '')
    WHEN 'object' THEN COALESCE(NULLIF(BTRIM(COALESCE(${ref}->>'text', ${ref}->>'name', ${ref}->>'value', ${text}, '')), ''), '')
    WHEN 'null' THEN ''
    ELSE COALESCE(BTRIM(COALESCE(${text}, '')), '')
  END`
}

function payloadFieldSql(category: string, field: string, table: string) {
  const payload = qualify(table, 'payload')
  const keys = [...new Set(referenceFilterKeys(category, null, field))].filter(Boolean).slice(0, 4)
  if (!keys.length) return `''`
  const scalars = keys.map((key) => `NULLIF(${payloadScalarSql(payload, quoteJsonKey(key))}, '')`)
  return `COALESCE(${scalars.join(', ')}, '')`
}

export function duplicateFieldExpression(category: string, field: string, table = '') {
  const name = field.trim()
  if (!name) return `''`
  const stoneDimension = category === STONE_TABLE ? stoneSpecificationDimensionNumberSql(name, qualify(table, 'payload')) : null
  if (stoneDimension) return `COALESCE(trim_scale(${stoneDimension})::text, '')`
  if (name === referenceIdFieldFor(category)) return `COALESCE(${qualify(table, 'business_id')}, '')`
  if (name === '创建人') {
    return `COALESCE((SELECT name FROM users WHERE feishu_union_id = ${qualify(table, 'created_by_union_id')}), '')`
  }
  if (name === '最后修改人') {
    return `COALESCE((SELECT name FROM users WHERE feishu_union_id = ${qualify(table, 'updated_by_union_id')}), '')`
  }
  if (name === '创建时间') {
    return `COALESCE(to_char(${qualify(table, 'created_at')} AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD HH24:MI:SS'), '')`
  }
  if (name === '最后修改时间') {
    return `COALESCE(to_char(${qualify(table, 'updated_at')} AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD HH24:MI:SS'), '')`
  }
  return payloadFieldSql(category, name, table)
}

export function referenceDuplicateKeySql(category: string, fields: string[], table = ''): ReferenceDuplicateKeySql | null {
  const sanitized = sanitizeDataWorkspaceDuplicateKeyFields(fields)
  if (!sanitized.length) return null
  const parts = sanitized.map((field) => duplicateFieldExpression(category, field, table))
  return {
    sql: parts.length === 1 ? parts[0]! : `(${parts.join(' || CHR(31) || ')})`,
    emptySql: parts.map((part) => `NULLIF(${part}, '') IS NULL`).join(' AND '),
  }
}

export function referenceDuplicateJoin(category: string, fields: string[]) {
  const key = referenceDuplicateKeySql(category, fields)
  if (!key) {
    return { cte: '', join: '', isDuplicateSql: 'FALSE' }
  }
  return {
    cte: `WITH duplicate_keys AS (
      SELECT ${key.sql} AS dup_key
        FROM reference_records
       WHERE category = $1 AND deleted_at IS NULL
         AND NOT (${key.emptySql})
       GROUP BY 1
      HAVING count(*) > 1
    ) `,
    join: `LEFT JOIN duplicate_keys dk ON dk.dup_key = (${key.sql})`,
    isDuplicateSql: 'dk.dup_key IS NOT NULL',
  }
}

export function duplicateColumnFilters(filters: Array<{ field: string; empty?: 'empty' | 'not_empty' }> | undefined, isDuplicateSql: string) {
  const filter = (filters ?? []).find((item) => item.field === DATA_WORKSPACE_DUPLICATE_COLUMN)
  if (!filter) return ''
  if (filter.empty === 'not_empty') return `\n         AND ${isDuplicateSql}`
  if (filter.empty === 'empty') return `\n         AND NOT (${isDuplicateSql})`
  return ''
}
