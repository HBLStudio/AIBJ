import { connectQuoteEventStream } from './quoteEvents'

export function subscribeSupplierRosterChanges(refresh: () => void) {
  return connectQuoteEventStream({
    url: '/api/quotes/events',
    onUpdate: () => undefined,
    onReconnect: refresh,
    extraEvents: { 'supplier_roster.updated': refresh },
  })
}
