const REDACTED = '[REDACTED]'

function sensitiveField(key: string) {
  const normalized = key.replace(/[-_]/g, '').toLowerCase()
  return /(?:token|secret|password|passwd|pwd)$/.test(normalized)
    || /^(?:signature|ticket|auth|authorization|proxyauthorization|cookie|setcookie)$/.test(normalized)
}

function sensitiveQuery(key: string) {
  return /^(?:code|state|error)$/i.test(key) || sensitiveField(key)
}

function redactParams(params: URLSearchParams) {
  for (const key of new Set(params.keys())) {
    if (sensitiveQuery(key)) params.set(key, REDACTED)
  }
}

export function redactUrl(value: string) {
  try {
    const isRelative = value.startsWith('/')
    const parsed = new URL(value, 'http://aibj.invalid')
    if (parsed.username) parsed.username = REDACTED
    if (parsed.password) parsed.password = REDACTED
    redactParams(parsed.searchParams)
    if (parsed.hash.includes('=')) {
      const params = new URLSearchParams(parsed.hash.slice(1))
      if ([...params.keys()].some(sensitiveQuery)) {
        redactParams(params)
        parsed.hash = params.toString()
      }
    }
    return isRelative ? `${parsed.pathname}${parsed.search}${parsed.hash}` : parsed.toString()
  } catch {
    return value.replace(/([?&#])([^=&#\s]+)=([^&#\s]*)/g, (match, separator: string, key: string) => {
      let decoded = key
      try { decoded = decodeURIComponent(key) } catch { /* Keep malformed keys readable. */ }
      return sensitiveQuery(decoded) ? `${separator}${key}=${REDACTED}` : match
    }).replace(/(\/\/)[^/\s@]+@/g, `$1${REDACTED}@`)
  }
}

export function redactLogText(value: string) {
  return value
    .replace(/(?:[a-z][a-z0-9+.-]*:\/\/|\/)[^\s"'<>]*/gi, (match) => redactUrl(match))
    .replace(/(^|\s)((?:authorization|proxy-authorization|cookie|set-cookie)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\r\n]+)/gi, `$1$2${REDACTED}`)
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/-]+=*/gi, `$1 ${REDACTED}`)
    .replace(/\b((?:[a-z][a-z_-]*(?:token|secret|password)|token|secret|password|passwd|pwd|signature|ticket|authorization|proxy-authorization|cookie|set-cookie)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;&#]+)/gi, `$1${REDACTED}`)
}

export function serializeError(error: unknown) {
  const source = error instanceof Error ? error : new Error(String(error))
  return {
    type: redactLogText(source.name),
    message: redactLogText(source.message),
    stack: source.stack ? redactLogText(source.stack) : redactLogText(source.name),
    ...(typeof (source as Error & { code?: unknown }).code === 'string'
      ? { code: redactLogText((source as Error & { code: string }).code) } : {}),
  }
}

export function serializeRequest(request: { method: string; url: string; socket?: { remoteAddress?: string } }) {
  return { method: request.method, url: redactUrl(request.url), remoteAddress: request.socket?.remoteAddress }
}

export function sanitizeLogValue(value: unknown, seen = new WeakSet<object>(), depth = 0): unknown {
  if (typeof value === 'string') return redactLogText(value)
  if (typeof value === 'bigint') return String(value)
  if (typeof value === 'function') return '[Function]'
  if (typeof value === 'symbol') return String(value)
  if (value === null || typeof value !== 'object') return value
  if (seen.has(value)) return '[Circular]'
  if (depth >= 8) return '[Truncated]'
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? 'Invalid Date' : value.toISOString()
  seen.add(value)
  try {
    if (value instanceof Error) {
      return {
        name: redactLogText(value.name), ...serializeError(value),
        ...('code' in value ? { code: sanitizeLogValue(value.code, seen, depth + 1) } : {}),
        ...('cause' in value ? { cause: sanitizeLogValue(value.cause, seen, depth + 1) } : {}),
      }
    }
    if (Array.isArray(value)) return value.map((item) => sanitizeLogValue(item, seen, depth + 1))
    const result: Record<string, unknown> = Object.create(null)
    for (const key of Object.keys(value)) {
      if (sensitiveField(key)) { result[key] = REDACTED; continue }
      try { result[key] = sanitizeLogValue((value as Record<string, unknown>)[key], seen, depth + 1) }
      catch { result[key] = '[Unreadable]' }
    }
    return result
  } finally { seen.delete(value) }
}
