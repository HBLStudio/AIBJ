/** Only extract context from a stored Feishu URL; never fetch an arbitrary attachment URL. */
export function notificationImageExtra(image: Record<string, unknown>): string | undefined {
  if (typeof image.extra === 'string' && image.extra.trim()) return image.extra.trim()
  for (const value of [image.tmp_url, image.url]) {
    if (typeof value !== 'string') continue
    try {
      const url = new URL(value)
      if (url.protocol !== 'https:' || url.hostname !== 'open.feishu.cn' || url.username || url.password) continue
      const extra = url.searchParams.get('extra')?.trim()
      if (extra && extra.length <= 16_000) return extra
    } catch { /* malformed historical URL has no usable context */ }
  }
  return undefined
}
