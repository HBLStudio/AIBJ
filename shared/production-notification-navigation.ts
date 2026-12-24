export function productionNotificationPath(type: string, businessId?: string | null, entityId?: string | null, title?: string) {
  const path = '/production-orders'
  if (type === 'production.procurement_ordered' || type === 'production.confirm_mold') return path
  const recordId = businessId?.trim() || entityId?.trim()
  if (!recordId) return path
  const status = type === 'production.confirm_void' || (type === 'production.void' && title === '生产单已作废') ? 'void' : 'all'
  return `${path}?${new URLSearchParams({ query: recordId, status, category: '', page: '1' })}`
}
