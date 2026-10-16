export function getLaborDetailId(pathname: string) {
  const match = pathname.match(/^\/labor-fee\/([^/]+)$/)
  if (!match) return null
  try {
    return decodeURIComponent(match[1]!)
  } catch {
    return null
  }
}
