import '../shared/load-env.js'
import pg from 'pg'
import { loadConfig } from '../shared/config.js'
import { updateBitableRecord } from '../api/src/feishu-base.js'

const config = loadConfig()
if (!config.DATABASE_URL) throw new Error('DATABASE_URL is required')
if (!config.FEISHU_QUOTE_BASE_TOKEN || !config.FEISHU_QUOTE_TABLE_ID) throw new Error('quote Feishu config is required')
if (!config.FEISHU_PRODUCTION_ORDER_BASE_TOKEN || !config.FEISHU_PRODUCTION_ORDER_TABLE_ID) throw new Error('production order Feishu config is required')
if (!config.FEISHU_LABOR_CONTRACT_BASE_TOKEN || !config.FEISHU_NEW_QUOTE_TABLE_ID) throw new Error('new quote Feishu config is required')

const pool = new pg.Pool({ connectionString: config.DATABASE_URL })
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value))

function fieldsOf(payload: unknown) {
  if (!isRecord(payload)) return null
  if (isRecord(payload.fields)) return payload.fields
  return payload
}

try {
  const quotes = await pool.query<{ id: string; record_id: string | null; payload: unknown }>('SELECT id, feishu_record_id AS record_id, payload FROM quotes WHERE deleted_at IS NULL')
  const quoteRecordByLocalId = new Map(quotes.rows.filter((row) => row.record_id).map((row) => [row.id, row.record_id!]))

  let quoteUpdated = 0
  for (const quote of quotes.rows) {
    if (!quote.record_id) continue
    await updateBitableRecord(config, config.FEISHU_QUOTE_BASE_TOKEN, config.FEISHU_QUOTE_TABLE_ID, quote.record_id, { 报价ID: quote.record_id })
    const nextPayload = isRecord(quote.payload) ? structuredClone(quote.payload) as Record<string, unknown> : { fields: {} }
    const nextFields = fieldsOf(nextPayload) ?? nextPayload
    nextFields.报价ID = quote.record_id
    await pool.query('UPDATE quotes SET payload = $2, sync_status = \'synced\' WHERE id = $1', [quote.id, JSON.stringify(nextPayload)])
    quoteUpdated += 1
  }

  const orders = await pool.query<{ id: string; quote_id: string; feishu_record_id: string | null }>(
    `SELECT id, quote_id, feishu_record_id FROM production_orders WHERE feishu_record_id IS NOT NULL ORDER BY created_at`,
  )
  let orderUpdated = 0
  for (const order of orders.rows) {
    const recordId = quoteRecordByLocalId.get(order.quote_id)
    if (!recordId) continue
    await updateBitableRecord(config, config.FEISHU_PRODUCTION_ORDER_BASE_TOKEN, config.FEISHU_PRODUCTION_ORDER_TABLE_ID, order.feishu_record_id!, { 报价ID: recordId })
    orderUpdated += 1
  }

  const productionQuotes = await pool.query<{ id: string; feishu_record_id: string; payload: unknown }>(
    `SELECT id, feishu_record_id, payload FROM production_quotes WHERE deleted_at IS NULL ORDER BY created_at`,
  )
  const client = await pool.connect()
  let laborUpdated = 0
  try {
    await client.query('BEGIN')
    for (const row of productionQuotes.rows) {
      const fields = fieldsOf(row.payload)
      const related = fields?.关联报价ID
      const relatedText = typeof related === 'string' ? related.trim() : Array.isArray(related) && isRecord(related[0]) && typeof related[0].text === 'string' ? related[0].text.trim() : ''
      if (!uuid.test(relatedText)) continue
      const recordId = quoteRecordByLocalId.get(relatedText)
      if (!recordId) continue
      await updateBitableRecord(config, config.FEISHU_LABOR_CONTRACT_BASE_TOKEN, config.FEISHU_NEW_QUOTE_TABLE_ID, row.feishu_record_id, { 关联报价ID: recordId })
      const nextPayload = isRecord(row.payload) ? structuredClone(row.payload) as Record<string, unknown> : { fields: {} }
      const nextFields = fieldsOf(nextPayload) ?? nextPayload
      nextFields.关联报价ID = recordId
      await client.query('UPDATE production_quotes SET payload = $2, sync_status = \'synced\', last_sync_error = NULL WHERE id = $1', [row.id, JSON.stringify(nextPayload)])
      laborUpdated += 1
    }
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
  console.log(JSON.stringify({ quotesUpdated: quoteUpdated, productionOrdersUpdated: orderUpdated, laborRecordsUpdated: laborUpdated }))
} finally {
  await pool.end()
}
