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
