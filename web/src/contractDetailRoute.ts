export function getContractDetailId(pathname: string) {
  const match = pathname.match(/^\/supplier-contracts\/([^/]+)$/)
  if (!match) return null
  try {
    return decodeURIComponent(match[1]!)
  } catch {
    return null
  }
}
