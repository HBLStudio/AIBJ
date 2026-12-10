import { referenceDisplayFieldsFor, referenceDisplayFieldsForTable, type ReferenceComponentConfig } from '../../shared/reference-config.js'
import { chainMaterialsForQuote } from '../../shared/detail-row-match.js'
import { normalizeStoredMaterial } from '../../shared/quote-product-options.js'
import { isDataWorkspaceDuplicateColumn, isReferenceDateField, isReferenceImageField, isReferenceNumericField, storedSpecificationFilterValue } from '../../shared/reference-field-types.js'
import { stoneSpecificationDimensionTextSql } from './reference-stone-specification.js'
import {
  isSupplierRosterPurchaserColumn,
  supplierRosterPurchaserNameSql,
  supplierRosterPurchaserNonEmptySql,
  supplierRosterPurchaserUnionIdSql,
} from './reference-supplier-purchaser.js'
import { isReferenceTextOperator, referenceTextItemsSql, referenceTextMatch, referenceTextValueSql } from './reference-text-filter.js'
import type { ReferenceColumnFilter } from './reference-filters.js'

export type { ReferenceColumnFilter } from './reference-filters.js'

const GOLD_CHAIN_MATERIALS = ['18K', '14K', '10K', '9K', '24K', 'PT950', 'PT900'] as const
const STYLE_FILTER_CATEGORIES = new Set([
  '倒模电镀费表',
  '利润表',
  '石位链工费表',
  '版费表',
  '执抛费表',
  '胚底费表',
])

function materialCategoryForQuote(material: string | null | undefined): string[] | null {
  const value = normalizeStoredMaterial(material)
  if (!value) return null
  return (GOLD_CHAIN_MATERIALS as readonly string[]).includes(value) || value === '金'
    ? ['金']
    : ['非金']
}

export function referenceMaterialFilter(config: ReferenceComponentConfig, material: string | null | undefined, parameterIndex: number) {
  const chainOrAccessory = ['链条表', '配件表'].includes(config.category)
  const categoryMaterial = ['镶工费表', '其他费表'].includes(config.category)
  const exactMaterial = config.category === '胚底费表'
  const materials = chainOrAccessory
    ? chainMaterialsForQuote(material)
    : categoryMaterial
      ? materialCategoryForQuote(material)
      : exactMaterial && material?.trim()
        ? [normalizeStoredMaterial(material)]
        : null
  if (!materials) return { sql: '', values: [] as unknown[] }
  return {
    sql: `\n         AND COALESCE(payload #>> '{fields,金属材质,0}', payload #>> '{fields,金属材质}') = ANY($${parameterIndex}::text[])`,
    values: [materials],
  }
}

export function referenceStyleFilter(config: ReferenceComponentConfig, style: string | null | undefined, parameterIndex: number) {
  const value = style?.trim()
  if (!value || !STYLE_FILTER_CATEGORIES.has(config.category)) return { sql: '', values: [] as unknown[] }
  return {
    sql: `\n         AND COALESCE(payload #>> '{fields,款式,0}', payload #>> '{fields,款式}') = $${parameterIndex}`,
    values: [value],
  }
}

const SPEC_FILTER_KEYS: Record<string, Record<string, string[]>> = {
  倒模电镀费: { 规格: ['规格(mm&g)', '规格', '规格(mm)', '倒模规格'] },
  倒模电镀费明细: { 规格: ['规格(mm&g)', '规格', '规格(mm)', '倒模规格'] },
  执抛费: { 规格: ['规格(mm&g)', '规格', '规格(mm)', '执抛规格'] },
  执抛费明细: { 规格: ['规格(mm&g)', '规格', '规格(mm)', '执抛规格'] },
  镶工费: { 石头规格: ['石头规格(mm)', '石头规格', '规格', '石头尺寸'] },
  镶工费明细: { 石头规格: ['石头规格(mm)', '石头规格', '规格', '石头尺寸'] },
  石位链工费: { 石头尺寸: ['石头尺寸(mm)', '石头尺寸', '石头规格', '规格'] },
  石位链工费明细: { 石头尺寸: ['石头尺寸(mm)', '石头尺寸', '石头规格', '规格'] },
  配件明细: { 配件规格: ['配件规格(mm)', '配件规格'] },
  配件费: { 配件规格: ['配件规格(mm)', '配件规格'] },
  链条明细: { 链条规格: ['链条规格(mm)', '链条规格'], 不足米长度: ['不足米长度(cm)', '不足米长度'] },
  链条费: { 链条规格: ['链条规格(mm)', '链条规格'], 不足米长度: ['不足米长度(cm)', '不足米长度'] },
  链条电镀费: { 链条规格: ['链条规格(mm)', '链条规格'] },
  链条电镀费明细: { 链条规格: ['链条规格(mm)', '链条规格'] },
  胚底费: { 规格: ['规格(g)', '规格', '胚底规格'] },
  胚底费明细: { 规格: ['规格(g)', '规格', '胚底规格'] },
  版费: { 规格: ['规格(g&pcs)', '规格', '版费规格'] },
  版费明细: { 规格: ['规格(g&pcs)', '规格', '版费规格'] },
}

export function referenceFilterKeys(key: string, material: string | null | undefined, label: string) {
  const fields = referenceDisplayFieldsFor(key, material) ?? referenceDisplayFieldsForTable(key)
  const configured = fields.find((item) => item.label === label || item.keys.includes(label))?.keys
  if (configured) return [...configured]
  const mapped = SPEC_FILTER_KEYS[key]?.[label]
  if (mapped) return mapped
  return [label]
}

export function referenceSearchFilter(key: string, material: string | null | undefined, search: string | null | undefined, parameterIndex: number) {
  const terms = (search ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 8)
  if (!terms.length) return { sql: '', values: [] as unknown[] }
  const displayKeys = [...new Set(referenceDisplayFieldsFor(key, material)?.flatMap((field) => field.keys) ?? [])]
  if (displayKeys.length) return {
    sql: terms.map((_, index) => `\n         AND EXISTS (SELECT 1 FROM unnest($${parameterIndex}::text[]) AS reference_field(field_key) WHERE COALESCE(payload->'fields'->reference_field.field_key, 'null'::jsonb)::text ILIKE $${parameterIndex + index + 1})`).join(''),
    values: [displayKeys, ...terms.map((term) => `%${term}%`)],
  }
  return {
    sql: terms.map((_, index) => `\n         AND EXISTS (SELECT 1 FROM jsonb_each(COALESCE(payload->'fields', '{}'::jsonb)) AS reference_field(field_key, field_value) WHERE reference_field.field_key NOT IN ('本地版本', '报价ID', '自动编号', '汇总', '分类汇总') AND reference_field.field_key NOT ILIKE '%候选%' AND reference_field.field_key NOT LIKE 'AI%' AND reference_field.field_key NOT ILIKE '%图片%' AND reference_field.field_key NOT ILIKE '%image%' AND reference_field.field_key NOT ILIKE '%附件%' AND reference_field.field_key NOT ILIKE '%attachment%' AND reference_field.field_key NOT ILIKE '%ID' AND COALESCE(reference_field.field_value, 'null'::jsonb)::text ILIKE $${parameterIndex + index})`).join(''),
    values: terms.map((term) => `%${term}%`),
  }
}

export function referenceFieldFilter(key: string, material: string | null | undefined, field: string | null | undefined, value: string | null | undefined, parameterIndex: number) {
  const label = field?.trim()
  const query = value?.trim()
  if (!label || !query || label.length > 100 || query.length > 240) return { sql: '', values: [] as unknown[] }
  const displayField = referenceDisplayFieldsFor(key, material)?.find((item) => item.label === label)
  const keys = displayField?.keys ?? [label]
  return {
    sql: `\n         AND EXISTS (SELECT 1 FROM unnest($${parameterIndex}::text[]) AS reference_field(field_key) WHERE COALESCE(payload->'fields'->reference_field.field_key, 'null'::jsonb)::text ILIKE $${parameterIndex + 1})`,
    values: [keys, `%${query}%`],
  }
}

export function referenceCascadeFilter(key: string, material: string | null | undefined, filters: Array<{ field: string; value: string }> | undefined, parameterIndex: number) {
  const sql: string[] = []
  const values: unknown[] = []
  for (const filter of (filters ?? []).slice(0, 8)) {
    const label = filter.field?.trim()
    const query = filter.value?.trim()
    if (!label || !query || label.length > 100 || query.length > 240) continue
    const keys = referenceFilterKeys(key, material, label)
    const fieldIndex = parameterIndex + values.length
    sql.push(`\n         EXISTS (SELECT 1 FROM unnest($${fieldIndex}::text[]) AS reference_field(field_key) WHERE COALESCE(payload->'fields'->reference_field.field_key, 'null'::jsonb)::text ILIKE $${fieldIndex + 1})`)
    values.push(keys, `%${query}%`)
  }
  return { sql: sql.length ? `\n         AND ${sql.join(' AND ')}` : '', values }
}

function referenceNumericTextSql() {
  return `NULLIF(regexp_replace(
           CASE jsonb_typeof(payload->'fields'->reference_field.field_key)
             WHEN 'number' THEN payload->'fields'->>reference_field.field_key
             WHEN 'array' THEN COALESCE(payload->'fields'->reference_field.field_key->>0, '')
             ELSE COALESCE(payload->'fields'->>reference_field.field_key, '')
           END,
           '[^0-9.-]', '', 'g'
         ), '')`
}

export function referenceColumnFilters(key: string, material: string | null | undefined, filters: ReferenceColumnFilter[] | undefined, parameterIndex: number) {
  const sql: string[] = []
  const values: unknown[] = []
  for (const filter of (filters ?? []).slice(0, 12)) {
    const label = filter.field?.trim()
    const selected = (filter.values ?? []).map((value) => storedSpecificationFilterValue(label ?? '', value)).filter(Boolean).slice(0, 100)
    const emptyMode = filter.empty === 'empty' || filter.empty === 'not_empty' ? filter.empty : undefined
    const operator = filter.operator
    if (!label || (!selected.length && !emptyMode) || label.length > 100 || isDataWorkspaceDuplicateColumn(label)) continue
    if (isSupplierRosterPurchaserColumn(key, label)) {
      if (emptyMode === 'empty') {
        sql.push(`\n         AND NOT ${supplierRosterPurchaserNonEmptySql()}`)
      } else if (emptyMode === 'not_empty') {
        sql.push(`\n         AND ${supplierRosterPurchaserNonEmptySql()}`)
      } else if (selected.length) {
        const valueIndex = parameterIndex + values.length
        const textOperator = isReferenceTextOperator(operator) ? operator : 'equals'
        const nameMatch = referenceTextMatch(supplierRosterPurchaserNameSql(), textOperator, selected, valueIndex)
        const idMatch = referenceTextMatch(`COALESCE(${supplierRosterPurchaserUnionIdSql()}, '')`, textOperator, selected, valueIndex)
        const combined = `(${nameMatch.sql} OR ${idMatch.sql})`
        const negate = textOperator === 'notEquals' || textOperator === 'notContains'
        sql.push(`\n         AND ${negate ? `NOT ${combined}` : combined}`)
        values.push(nameMatch.values)
      }
      continue
    }
    const derivedStoneValue = key === '石头表' ? stoneSpecificationDimensionTextSql(label) : null
    if (derivedStoneValue) {
      const valueIndex = parameterIndex + values.length
      const numericValue = `NULLIF(${derivedStoneValue}, '')::numeric`
      if (emptyMode === 'empty') {
        sql.push(`\n         AND NULLIF(${derivedStoneValue}, '') IS NULL`)
      } else if (emptyMode === 'not_empty') {
        sql.push(`\n         AND NULLIF(${derivedStoneValue}, '') IS NOT NULL`)
      } else if (selected.length) {
        const comparison = operator === 'notEquals' ? '<>' : operator === 'greaterThan' ? '>' : operator === 'greaterOrEqual' ? '>=' : operator === 'lessThan' ? '<' : operator === 'lessOrEqual' ? '<=' : operator === 'between' ? 'between' : '='
        if (comparison === 'between') {
          if (selected.length < 2) continue
          sql.push(`\n         AND ${numericValue} BETWEEN $${valueIndex}::numeric AND $${valueIndex + 1}::numeric`)
          values.push(selected[0], selected[1])
        } else {
          sql.push(`\n         AND ${numericValue} ${comparison} $${valueIndex}::numeric`)
          values.push(selected[0])
        }
      }
      continue
    }
    const keys = referenceFilterKeys(key, material, label)
    const fieldIndex = parameterIndex + values.length
    const textField = !isReferenceNumericField(label) && !isReferenceDateField(label) && !isReferenceImageField(label)
    const nonEmpty = textField
      ? `EXISTS (SELECT 1 FROM ${referenceTextItemsSql} WHERE NULLIF(${referenceTextValueSql}, '') IS NOT NULL)`
      : `NULLIF(BTRIM(COALESCE(payload->'fields'->>reference_field.field_key, '')), '') IS NOT NULL AND COALESCE(payload->'fields'->reference_field.field_key, 'null'::jsonb) <> '[]'::jsonb`
    if (emptyMode === 'empty') {
      sql.push(`\n         AND NOT EXISTS (SELECT 1 FROM unnest($${fieldIndex}::text[]) AS reference_field(field_key) WHERE ${nonEmpty})`)
      values.push(keys)
    } else if (emptyMode === 'not_empty') {
      sql.push(`\n         AND EXISTS (SELECT 1 FROM unnest($${fieldIndex}::text[]) AS reference_field(field_key) WHERE ${nonEmpty})`)
      values.push(keys)
    } else if (textField && isReferenceTextOperator(operator)) {
      const match = referenceTextMatch(referenceTextValueSql, operator, selected, fieldIndex + 1)
      const negate = operator === 'notEquals' || operator === 'notContains'
      sql.push(`\n         AND ${negate ? 'NOT ' : ''}EXISTS (SELECT 1 FROM unnest($${fieldIndex}::text[]) AS reference_field(field_key) CROSS JOIN LATERAL ${referenceTextItemsSql} WHERE ${match.sql})`)
      values.push(keys, match.values)
    } else if (isReferenceDateField(label)) {
      const dateValue = `CASE
           WHEN jsonb_typeof(payload->'fields'->reference_field.field_key) = 'number'
             THEN to_timestamp((payload->'fields'->>reference_field.field_key)::double precision / 1000.0)
           WHEN COALESCE(payload->'fields'->>reference_field.field_key, '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
             THEN (payload->'fields'->>reference_field.field_key)::timestamptz
           ELSE NULL
         END`
      const dateExpr = `(parsed.ts AT TIME ZONE 'Asia/Shanghai')::date`
      const parsed = `CROSS JOIN LATERAL (SELECT ${dateValue} AS ts) AS parsed`
      const comparison = operator === 'before' ? '<' : operator === 'after' ? '>' : operator === 'onOrBefore' ? '<=' : operator === 'onOrAfter' ? '>=' : operator === 'between' ? 'between' : '='
      if (comparison === 'between') {
        if (selected.length < 2) continue
        sql.push(`\n         AND EXISTS (SELECT 1 FROM unnest($${fieldIndex}::text[]) AS reference_field(field_key) ${parsed} WHERE parsed.ts IS NOT NULL AND ${dateExpr} BETWEEN $${fieldIndex + 1}::date AND $${fieldIndex + 2}::date)`)
        values.push(keys, selected[0], selected[1])
      } else if (selected.length) {
        sql.push(`\n         AND EXISTS (SELECT 1 FROM unnest($${fieldIndex}::text[]) AS reference_field(field_key) ${parsed} WHERE parsed.ts IS NOT NULL AND ${dateExpr} ${comparison} $${fieldIndex + 1}::date)`)
        values.push(keys, selected[0])
      }
    } else if (operator || isReferenceNumericField(label)) {
      const comparison = operator === 'notEquals' ? '<>' : operator === 'greaterThan' ? '>' : operator === 'greaterOrEqual' ? '>=' : operator === 'lessThan' ? '<' : operator === 'lessOrEqual' ? '<=' : operator === 'between' ? 'between' : '='
      const numericText = referenceNumericTextSql()
      const numericValue = `${numericText}::numeric`
      const parsed = `CROSS JOIN LATERAL (SELECT ${numericText} AS numeric_text) AS parsed`
      const validNumber = `parsed.numeric_text ~ '^-?[0-9]+(\\.[0-9]+)?$'`
      if (comparison === 'between') {
        if (selected.length < 2) continue
        sql.push(`\n         AND EXISTS (SELECT 1 FROM unnest($${fieldIndex}::text[]) AS reference_field(field_key) ${parsed} WHERE ${validNumber} AND ${numericValue} BETWEEN $${fieldIndex + 1}::numeric AND $${fieldIndex + 2}::numeric)`)
        values.push(keys, selected[0], selected[1])
      } else if (selected.length) {
        sql.push(`\n         AND EXISTS (SELECT 1 FROM unnest($${fieldIndex}::text[]) AS reference_field(field_key) ${parsed} WHERE ${validNumber} AND ${numericValue} ${comparison} $${fieldIndex + 1}::numeric)`)
        values.push(keys, selected[0])
      }
    } else if (!isReferenceImageField(label)) {
      sql.push(`\n         AND EXISTS (SELECT 1 FROM unnest($${fieldIndex}::text[]) AS reference_field(field_key) WHERE COALESCE(payload->'fields'->reference_field.field_key, 'null'::jsonb)::text ILIKE ANY($${fieldIndex + 1}::text[]))`)
      values.push(keys, selected.map((value) => `%${value}%`))
    }
  }
  return { sql: sql.length ? sql.join('') : '', values }
}

export function referenceSortExpression(key: string, material: string | null | undefined, field: string | null | undefined) {
  const label = field?.trim()
  if (!label || label.length > 100) return null
  if (isSupplierRosterPurchaserColumn(key, label)) {
    return `NULLIF(${supplierRosterPurchaserNameSql()}, '')`
  }
  const keys = referenceFilterKeys(key, material, label).slice(0, 4)
  if (!keys.length) return null
  const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
  const textValue = `NULLIF(COALESCE(${keys.map((item) => `(payload->'fields'->>${quote(item)})`).join(', ')}, ''), '')`
  if (isReferenceNumericField(label)) {
    const numericText = `NULLIF(regexp_replace(COALESCE(${keys.map((item) => `(payload->'fields'->>${quote(item)})`).join(', ')}, ''), '[^0-9.-]', '', 'g'), '')`
    return `CASE WHEN ${numericText} ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN ${numericText}::numeric END`
  }
  return textValue
}
