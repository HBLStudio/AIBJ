export function productionNotificationPath(type: string, businessId?: string | null, entityId?: string | null) {
  const path = '/production-orders'
  if (type === 'production.procurement_ordered' || type === 'production.confirm_mold') return path
  const recordId = businessId?.trim() || entityId?.trim()
  if (!recordId) return path
  return `${path}?${new URLSearchParams({ query: recordId, status: 'all', category: '', page: '1' })}`
}
