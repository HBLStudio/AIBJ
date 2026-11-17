export type ImageDisplaySize = 'thumb' | 'detail'

const imageRoute = /^\/api\/(?:(?:quotes|production-workspace|labor-fee-confirmations|supplier-contracts)\/[^/]+|reference-records\/[^/]+\/[^/]+)\/images\/[^/]+$/

/** Display URLs only. Keep the original URL in records, viewers and downloads. */
export function imageDisplayUrl(
  original: string,
  size: ImageDisplaySize,
  origin = typeof window === 'undefined' ? undefined : window.location.origin,
): string {
  if (!original) return original
  const relative = original.startsWith('/') && !original.startsWith('//')
  if (!relative && (!origin || !/^(?:https?:)?\/\//i.test(original))) return original
  try {
    const url = new URL(original, origin ?? 'http://image-display.invalid')
    if (url.origin !== (origin ?? 'http://image-display.invalid') || !/^https?:$/.test(url.protocol)) return original
    if (!imageRoute.test(url.pathname)) return original
    const hashAt = original.indexOf('#')
    const hash = hashAt < 0 ? '' : original.slice(hashAt)
    const beforeHash = hashAt < 0 ? original : original.slice(0, hashAt)
    const queryAt = beforeHash.indexOf('?')
    const prefix = queryAt < 0 ? beforeHash : beforeHash.slice(0, queryAt)
    const query = new URLSearchParams(queryAt < 0 ? '' : beforeHash.slice(queryAt + 1))
    query.set('preview', size)
    return `${prefix}?${query}${hash}`
  } catch {
    return original
  }
}

/** Only replace the failed preview; never assign src again after original failure. */
export function fallbackImageToOriginal(
  image: Pick<HTMLImageElement, 'getAttribute' | 'setAttribute'>,
  original: string,
  display: string,
): boolean {
  if (display === original || image.getAttribute('src') !== display) return false
  image.setAttribute('src', original)
  return true
}
