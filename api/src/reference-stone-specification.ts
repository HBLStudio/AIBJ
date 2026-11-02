import {
  isStoneSpecificationDimensionField,
  stoneSpecificationDimensionIndex,
} from '../../shared/stone-specification.js'

const NUMERIC_PATTERN = "^[+-]?([0-9]+([.][0-9]*)?|[.][0-9]+)$"

function payloadFieldTextSql(name: '石头规格' | '规格', payload: string) {
  const value = `${payload}->'fields'->'${name}'`
  return `(CASE jsonb_typeof(${value})
    WHEN 'array' THEN CASE jsonb_typeof(${value}->0)
      WHEN 'object' THEN COALESCE(${value}->0->>'text', ${value}->0->>'name', ${value}->0->>'value', '')
      ELSE COALESCE(${value}->>0, '')
    END
    WHEN 'object' THEN COALESCE(${value}->>'text', ${value}->>'name', ${value}->>'value', '')
    ELSE COALESCE(${payload}->'fields'->>'${name}', '')
  END)`
}

function stoneSpecificationSql(payload: string) {
  return `(COALESCE(
    NULLIF(BTRIM(${payloadFieldTextSql('石头规格', payload)}), ''),
    BTRIM(${payloadFieldTextSql('规格', payload)}),
    ''
  ))`
}

export function stoneSpecificationDimensionTextSql(field: string, payload = 'payload'): string | null {
  const index = stoneSpecificationDimensionIndex(field)
  if (index == null) return null
  const specification = stoneSpecificationSql(payload)
  const part = `BTRIM(split_part(${specification}, '*', ${index + 1}))`
  const starCount = `(length(${specification}) - length(replace(${specification}, '*', '')))`
  const hasPart = index === 0 ? 'TRUE' : `${starCount} >= ${index}`
  return `(CASE WHEN ${hasPart} AND ${part} ~ '${NUMERIC_PATTERN}' THEN ${part} ELSE '' END)`
}

export function stoneSpecificationDimensionNumberSql(field: string, payload = 'payload'): string | null {
  if (!isStoneSpecificationDimensionField(field)) return null
  const text = stoneSpecificationDimensionTextSql(field, payload)
  return text ? `NULLIF(${text}, '')::numeric` : null
}
