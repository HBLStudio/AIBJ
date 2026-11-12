import { businessRecordIdSql } from './business-record-ids.js'

export const notificationBusinessIdSql = `CASE n.entity_type
  WHEN 'quote' THEN ${businessRecordIdSql('quotation', 'n.entity_id')}
  WHEN 'production_order' THEN ${businessRecordIdSql('production', 'n.entity_id')}
  WHEN 'labor_fee_confirmation' THEN ${businessRecordIdSql('labor', 'n.entity_id')}
  WHEN 'supplier_contract' THEN ${businessRecordIdSql('contract', 'n.entity_id')}
END`

export type NotificationCursor = { time: string; id: string }
export function notificationCursor(value: unknown): NotificationCursor | null {
  if (typeof value !== 'string' || value.length > 500) return null
  try {
    const cursor = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as NotificationCursor
    if (typeof cursor.time !== 'string' || !/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}(?::?\d{2})?)$/.test(cursor.time)
      || !Number.isFinite(Date.parse(cursor.time)) || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(cursor.id)) return null
    return cursor
  } catch { return null }
}

export function encodeNotificationCursor(time: string, id: string) {
  return Buffer.from(JSON.stringify({ time, id })).toString('base64url')
}
