import type { AppConfig } from '../../shared/config.js'

type EventLike = { fileToken: string; tableId: string }
type Queryable = { query: (sql: string, params?: unknown[]) => Promise<unknown> }

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : ''
}

export function productionOrderBaseTokens(config: AppConfig) {
  return [...new Set([
    config.FEISHU_PRODUCTION_ORDER_BASE_TOKEN,
    config.FEISHU_LABOR_CONTRACT_BASE_TOKEN,
  ].filter((token): token is string => Boolean(token)))]
}

export function isProductionOrderTableEvent(event: EventLike, config: AppConfig) {
  return Boolean(
    config.FEISHU_PRODUCTION_ORDER_TABLE_ID
    && event.tableId === config.FEISHU_PRODUCTION_ORDER_TABLE_ID
    && productionOrderBaseTokens(config).includes(event.fileToken)
  )
}

export async function findLinkedNewQuoteRecordIds(db: Queryable, productionRecordId: string) {
  const recordId = text(productionRecordId)
  if (!recordId) return []
  const result = await db.query(
    `SELECT feishu_record_id
       FROM production_quotes
      WHERE production_record_id = $1
        AND deleted_at IS NULL
        AND feishu_record_id IS NOT NULL
        AND btrim(feishu_record_id) <> ''`,
    [recordId],
  )
  const rows = result && typeof result === 'object' && 'rows' in result
    ? (result as { rows?: Array<{ feishu_record_id?: unknown }> }).rows ?? []
    : []
  return [...new Set(rows.map((row) => text(row.feishu_record_id)).filter(Boolean))]
}

export async function findLinkedNewQuoteRecordIdsBatch(db: Queryable, productionRecordIds: string[]): Promise<Map<string, string[]>> {
  const uniqueIds = [...new Set(productionRecordIds.map(text).filter(Boolean))]
  const grouped = new Map<string, string[]>()
  if (!uniqueIds.length) return grouped
  if (uniqueIds.length === 1) {
    const ids = await findLinkedNewQuoteRecordIds(db, uniqueIds[0]!)
    if (ids.length) grouped.set(uniqueIds[0]!, ids)
    return grouped
  }
  const result = await db.query(
    `SELECT production_record_id, feishu_record_id
       FROM production_quotes
      WHERE production_record_id = ANY($1::text[])
        AND deleted_at IS NULL
        AND feishu_record_id IS NOT NULL
        AND btrim(feishu_record_id) <> ''`,
    [uniqueIds],
  )
  const rows = result && typeof result === 'object' && 'rows' in result
    ? (result as { rows?: Array<{ production_record_id?: unknown; feishu_record_id?: unknown }> }).rows ?? []
    : []
  for (const row of rows) {
    const prodId = text(row.production_record_id)
    const quoteId = text(row.feishu_record_id)
    if (!prodId || !quoteId) continue
    const list = grouped.get(prodId) ?? []
    if (!list.includes(quoteId)) list.push(quoteId)
    grouped.set(prodId, list)
  }
  return grouped
}
