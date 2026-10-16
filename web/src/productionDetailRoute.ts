export function getProductionDetailId(pathname: string) {
  const match = pathname.match(/^\/production-orders\/([^/]+)$/)
  if (!match) return null
  try {
    return decodeURIComponent(match[1]!)
  } catch {
    return null
  }
}
