const URI_SCHEME_RE = /^[a-z][a-z\d+.-]*:/i
const HTTP_SCHEME_RE = /^https?:\/\//i

function hasAsciiControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

function isValidHttpUrl(url: URL): boolean {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
  if (!url.hostname) return false
  return true
}

/**
 * Normalizes a user-supplied link into a safe http/https URL.
 * Rejects non-http(s) schemes (including schemeless-slash forms like
 * `javascript:123` or `data:text/html,...`), protocol-relative URLs,
 * whitespace, and ASCII control characters.
 */
export function normalizeSafeHttpUrl(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed || hasAsciiControlChar(trimmed) || /\s/.test(trimmed)) return null
  if (trimmed.startsWith('//') || trimmed.startsWith('\\\\') || trimmed.startsWith('/')) return null

  const hasScheme = URI_SCHEME_RE.test(trimmed)
  if (hasScheme && !HTTP_SCHEME_RE.test(trimmed)) return null

  const candidate = hasScheme ? trimmed : `https://${trimmed}`
  if (!hasScheme) {
    // Reject bare words without a domain separator (unless localhost / IPv6)
    const hostPart = trimmed.split(/[/?#]/, 1)[0] ?? ''
    if (!hostPart.includes('.') && !/^localhost(?::\d+)?$/i.test(hostPart)) return null
  }

  let parsed: URL
  try {
    parsed = new URL(candidate)
  } catch {
    return null
  }
  if (!isValidHttpUrl(parsed)) return null
  return candidate
}

/**
 * Returns a safe `href` suitable for rendering in `<a href={...}>` for external
 * user-supplied links, or `null` if the value is not a safe http/https URL.
 */
export function safeHttpHref(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null
  return normalizeSafeHttpUrl(raw)
}

/**
 * Checks whether a value is a safe same-origin relative path (starts with `/`
 * and cannot be normalized into a protocol-relative redirect like `//` or `/\`).
 */
export function isSafeSameOriginPath(raw: unknown): raw is string {
  return (
    typeof raw === 'string' &&
    raw.startsWith('/') &&
    !raw.startsWith('//') &&
    !raw.startsWith('/\\') &&
    !hasAsciiControlChar(raw)
  )
}

/**
 * Validates a URL used for legacy record links or iframes: permits either a
 * safe same-origin relative path or an explicit http/https URL.
 */
export function safeLegacyRecordHref(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed || hasAsciiControlChar(trimmed)) return null
  if (isSafeSameOriginPath(trimmed)) return trimmed
  if (!HTTP_SCHEME_RE.test(trimmed)) return null
  try {
    const parsed = new URL(trimmed)
    return isValidHttpUrl(parsed) ? trimmed : null
  } catch {
    return null
  }
}

/**
 * Validates an external URL strictly requiring explicit http:// or https://.
 */
export function safeExternalHttpUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed || hasAsciiControlChar(trimmed) || !HTTP_SCHEME_RE.test(trimmed)) return null
  try {
    const parsed = new URL(trimmed)
    return isValidHttpUrl(parsed) ? parsed.toString() : null
  } catch {
    return null
  }
}
