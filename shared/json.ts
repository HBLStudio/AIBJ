export function parseJsonObject(value: unknown): Record<string, unknown> | null {
  const parsed = typeof value === 'string'
    ? (() => { try { return JSON.parse(value) as unknown } catch { return null } })()
    : value
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null
}

export function jsonbParam(value: unknown): string {
  const encoded = JSON.stringify(value)
  if (typeof encoded !== 'string') throw new Error('jsonb_param_invalid')
  return encoded
}

export function parseJsonArray(value: unknown, options: { maxItems?: number; maxChars?: number } = {}): unknown[] | null {
  if (typeof value === 'string' && options.maxChars !== undefined && value.length > options.maxChars) return null
  const parsed = typeof value === 'string'
    ? (() => { try { return JSON.parse(value) as unknown } catch { return null } })()
    : value
  if (!Array.isArray(parsed)) return null
  if (options.maxItems !== undefined && parsed.length > options.maxItems) return null
  return parsed
}
