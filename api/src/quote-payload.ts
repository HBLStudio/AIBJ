export type QuotePayload = {
  fields: Record<string, unknown>
  [key: string]: unknown
}

const MAX_QUOTE_PAYLOAD_KEYS = 200
const MAX_QUOTE_KEY_LENGTH = 200
const MAX_QUOTE_VALUE_DEPTH = 12
const MAX_QUOTE_VALUE_CHILDREN = 400
const MAX_QUOTE_VALUE_STRING = 256_000
const MAX_QUOTE_VALUE_CHARS = 8 * 1024 * 1024

const INVALID_VALUE = Symbol('invalid quote payload value')

type ValueBudget = { chars: number }

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function normalizeValue(value: unknown, depth: number, budget: ValueBudget): unknown | typeof INVALID_VALUE {
  if (value === null || typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : INVALID_VALUE
  if (typeof value === 'string') {
    if (value.length > MAX_QUOTE_VALUE_STRING || budget.chars + value.length > MAX_QUOTE_VALUE_CHARS) {
      return INVALID_VALUE
    }
    budget.chars += value.length
    return value
  }
  if (depth >= MAX_QUOTE_VALUE_DEPTH) return INVALID_VALUE
  if (Array.isArray(value)) {
    const items: unknown[] = []
    for (const item of value.slice(0, MAX_QUOTE_VALUE_CHILDREN)) {
      const normalized = normalizeValue(item, depth + 1, budget)
      if (normalized !== INVALID_VALUE) items.push(normalized)
    }
    return items
  }
  if (!isObject(value)) return INVALID_VALUE

  const entries = Object.entries(value)
  const result: Record<string, unknown> = {}
  let invalidEntry = false
  for (const [key, item] of entries.slice(0, MAX_QUOTE_PAYLOAD_KEYS)) {
    if (key.length > MAX_QUOTE_KEY_LENGTH || budget.chars + key.length > MAX_QUOTE_VALUE_CHARS) continue
    const normalized = normalizeValue(item, depth + 1, budget)
    if (normalized !== INVALID_VALUE) {
      budget.chars += key.length
      result[key] = normalized
    } else {
      invalidEntry = true
    }
  }
  if (invalidEntry && Object.keys(result).length === 0 && entries.length > 0) return INVALID_VALUE
  return result
}

function boundedObject(value: unknown): Record<string, unknown> {
  if (!isObject(value)) return {}
  const budget: ValueBudget = { chars: 0 }
  const normalized = normalizeValue(value, 0, budget)
  return normalized && typeof normalized === 'object' && !Array.isArray(normalized)
    ? normalized as Record<string, unknown>
    : {}
}

export function parseQuotePayload(value: unknown): QuotePayload {
  if (!isObject(value)) return { fields: {} }
  const payload = boundedObject(value)
  delete payload.fields
  return {
    ...Object.fromEntries(Object.entries(payload).slice(0, MAX_QUOTE_PAYLOAD_KEYS - 1)),
    fields: boundedObject(value.fields),
  }
}

export function quotePayloadFields(value: unknown): Record<string, unknown> {
  return parseQuotePayload(value).fields
}

export function quoteShouldTriggerRecognition(fields: Record<string, unknown>): boolean {
  const flag = fields.触发识别
  if (flag === true || flag === 'true') return true
  if (flag === false || flag === 'false') return false
  return fields.识别状态 === '识别中'
}
