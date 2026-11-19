export type ReferenceTextOperator = 'equals' | 'notEquals' | 'contains' | 'notContains'

export function isReferenceTextOperator(value: unknown): value is ReferenceTextOperator {
  return value === 'equals' || value === 'notEquals' || value === 'contains' || value === 'notContains'
}

export function referenceTextMatch(expression: string, operator: ReferenceTextOperator, values: string[], index: number) {
  const contains = operator === 'contains' || operator === 'notContains'
  return {
    sql: `${expression} ${contains ? 'ILIKE' : '='} ANY($${index}::text[])`,
    values: contains ? values.map(value => `%${value.replace(/[\\%_]/g, '\\$&')}%`) : values,
  }
}

// Feishu select values are arrays; local text fields can be scalar JSON values.
export const referenceTextItemsSql = `jsonb_array_elements(
  CASE WHEN jsonb_typeof(payload->'fields'->reference_field.field_key) = 'array'
    THEN payload->'fields'->reference_field.field_key
    ELSE jsonb_build_array(payload->'fields'->reference_field.field_key)
  END
) AS reference_text_item(value)`

export const referenceTextValueSql = `BTRIM(CASE WHEN jsonb_typeof(reference_text_item.value) = 'object'
  THEN COALESCE(reference_text_item.value->>'text', reference_text_item.value->>'name', reference_text_item.value->>'value')
  ELSE reference_text_item.value #>> '{}' END)`
