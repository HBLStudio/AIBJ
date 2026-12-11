export function productionPayloadBoolean(payload: unknown, key: string): boolean | undefined {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return undefined
  const value = (payload as Record<string, unknown>)[key]
  if (value === true || value === 'true') return true
  if (value === false || value === 'false') return false
  return undefined
}
