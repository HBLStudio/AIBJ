export function getQuoteDetailId(pathname: string) {
  const match = pathname.match(/^\/quotes\/([^/]+)$/)
  if (!match) return null
  try {
    return decodeURIComponent(match[1]!)
  } catch {
    return null
  }
}
