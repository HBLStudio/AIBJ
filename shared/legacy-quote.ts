export const DEFAULT_LEGACY_QUOTE_PUBLIC_BASE_URL = 'https://www.u622068.nyat.app:43428'
export const DEFAULT_LEGACY_LABOR_PUBLIC_BASE_URL = DEFAULT_LEGACY_QUOTE_PUBLIC_BASE_URL
export const LEGACY_QUOTE_SYSTEM_ID_FIELD = '旧系统ID'
export const LEGACY_QUOTE_DETAILS_FIELD = '旧报价明细'
export const LEGACY_QUOTE_FIELDS = [LEGACY_QUOTE_SYSTEM_ID_FIELD, LEGACY_QUOTE_DETAILS_FIELD] as const
export const LEGACY_QUOTE_DETAILS_COMMENT_SOURCE_KEY = 'legacy_quote_details'
export const LEGACY_QUOTE_DETAILS_COMMENT_TITLE = '【旧报价明细】'
export const LEGACY_QUOTE_IMPORT_ACTION = 'quote.legacy_import'
export const LEGACY_QUOTE_IMPORT_ACTOR_NAME = '黄彬琳'

function firstText(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (Array.isArray(value)) {
    for (const item of value) {
      const text = firstText(item)
      if (text) return text
    }
    return ''
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return firstText(record.text ?? record.name)
  }
  return ''
}

function fieldEmpty(value: unknown) {
  if (value == null) return true
  if (typeof value === 'string' && !value.trim()) return true
  if (Array.isArray(value) && value.length === 0) return true
  return false
}

export function quoteLegacySystemId(fields: Record<string, unknown> | null | undefined): string {
  if (!fields) return ''
  return firstText(fields[LEGACY_QUOTE_SYSTEM_ID_FIELD])
}

export function quoteLegacyDetails(fields: Record<string, unknown> | null | undefined): string {
  if (!fields) return ''
  const value = fields[LEGACY_QUOTE_DETAILS_FIELD]
  if (typeof value === 'string') return value.trim()
  return firstText(value)
}

export function isLegacyImportedQuote(fields: Record<string, unknown> | null | undefined): boolean {
  return Boolean(quoteLegacySystemId(fields))
}

export function keepLocalLegacyQuoteFields(incoming: Record<string, unknown>, previous: Record<string, unknown>) {
  for (const key of LEGACY_QUOTE_FIELDS) {
    if (fieldEmpty(incoming[key]) && !fieldEmpty(previous[key])) incoming[key] = previous[key]
  }
}

export function stripLegacyQuoteFields(fields: Record<string, unknown>) {
  delete fields[LEGACY_QUOTE_SYSTEM_ID_FIELD]
  delete fields[LEGACY_QUOTE_DETAILS_FIELD]
  return fields
}

export function legacyQuoteFeishuWriteFields(fields: Record<string, unknown>): Record<string, string> {
  const written: Record<string, string> = {}
  const legacySystemId = quoteLegacySystemId(fields)
  const legacyDetails = quoteLegacyDetails(fields)
  if (legacySystemId) written[LEGACY_QUOTE_SYSTEM_ID_FIELD] = legacySystemId
  if (legacyDetails) written[LEGACY_QUOTE_DETAILS_FIELD] = legacyDetails
  return written
}

export function legacyQuoteDetailUrl(baseUrl: string | undefined | null, legacyId: string | null | undefined): string | null {
  const id = typeof legacyId === 'string' ? legacyId.trim() : ''
  if (!id) return null
  const raw = (typeof baseUrl === 'string' && baseUrl.trim() ? baseUrl : DEFAULT_LEGACY_QUOTE_PUBLIC_BASE_URL).replace(/\/$/, '')
  try {
    const parsed = new URL(raw)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
  } catch {
    return null
  }
  return `${raw}/?recordId=${encodeURIComponent(id)}`
}

export function legacyLaborDetailUrl(baseUrl: string | undefined | null, legacyId: string | null | undefined): string | null {
  const id = typeof legacyId === 'string' ? legacyId.trim() : ''
  if (!id) return null
  const raw = (typeof baseUrl === 'string' && baseUrl.trim() ? baseUrl : DEFAULT_LEGACY_LABOR_PUBLIC_BASE_URL).replace(/\/$/, '')
  try {
    const parsed = new URL(raw)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
  } catch {
    return null
  }
  return `${raw}/?laborFeeRecordId=${encodeURIComponent(id)}`
}
