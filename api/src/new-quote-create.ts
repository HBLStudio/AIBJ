import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { createBitableRecord } from './feishu-base.js'
import { enqueuePendingLaborSaveRecords } from './labor-save-records.js'
import { payloadFieldText, payloadFields } from './new-quote-fields.js'
import { stableFeishuCreateToken } from './feishu-create-token.js'

const UNIQUE_VIOLATION = '23505'

type CreateQuoteRow = {
  id: string
  feishu_record_id: string | null
  production_record_id: string | null
  labor_type: string | null
  labor_status: string | null
  contract_status: string | null
  payload: unknown
  source_base_token: string
  source_table_id: string
}

function numeric(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  const parsed = Number(payloadFieldText(value))
  return Number.isFinite(parsed) ? parsed : null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

const FEISHU_RECORD_ID = /^rec[A-Za-z0-9]+$/

export function feishuLinkRecordIds(value: unknown): string[] {
  const items = Array.isArray(value) ? value : value == null ? [] : [value]
  const ids = items.flatMap((item) => {
    if (typeof item === 'string' && item.trim()) return [item.trim()]
    if (!isRecord(item)) return []
    if (Array.isArray(item.record_ids)) return feishuLinkRecordIds(item.record_ids)
    if (Array.isArray(item.link_record_ids)) return feishuLinkRecordIds(item.link_record_ids)
    if (typeof item.record_id === 'string' && item.record_id.trim()) return [item.record_id.trim()]
    if (typeof item.id === 'string' && item.id.trim()) return [item.id.trim()]
    if (typeof item.text === 'string' && item.text.trim()) return [item.text.trim()]
    return []
  })
  return [...new Set(ids)]
}

export function feishuRecordIds(value: unknown): string[] {
  return feishuLinkRecordIds(value).filter((id) => FEISHU_RECORD_ID.test(id))
}

export function linkedProductionRecordId(fields: Record<string, unknown>): string | null {
  return feishuRecordIds(fields.生产单记录ID)[0] ?? feishuRecordIds(fields.关联生产单)[0] ?? null
}

export function newQuoteFormulaFieldsPending(fields: Record<string, unknown>) {
  return Boolean(linkedProductionRecordId(fields) && feishuRecordIds(fields.生产单记录ID).length === 0)
}

export function newQuoteCreateFields(row: {
  production_record_id: string | null
  labor_type: string | null
  labor_status: string | null
  contract_status: string | null
  payload: unknown
}) {
  const fields = payloadFields(row.payload)
  const created: Record<string, unknown> = {
    工费类型: row.labor_type || '涨价工费',
    确认工费状态: row.labor_status || '报价处理',
    合同状态: row.contract_status || '未下发',
  }
  const productionIds = feishuLinkRecordIds(fields.生产单记录ID)
  if (!productionIds.length && row.production_record_id) productionIds.push(row.production_record_id)
  if (productionIds.length) created.生产单记录ID = productionIds
  const laborFee = numeric(fields.工费)
  if (laborFee !== null) created.工费 = laborFee
  const plateFee = numeric(fields.给供应商的版费)
  if (plateFee !== null) created.给供应商的版费 = plateFee
  const supplier = payloadFieldText(fields.修改供应商)
  if (supplier) created.修改供应商 = supplier
  return created
}

function isUniqueViolation(error: unknown) {
  return Boolean(error && typeof error === 'object' && 'code' in error && (error as { code: string }).code === UNIQUE_VIOLATION)
}

async function retireInboundNewQuote(
  client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<{ id: string }>; rowCount?: number | null }> },
  localQuoteId: string,
  recordId: string,
  baseToken: string,
  tableId: string,
) {
  const inbound = await client.query(
    `SELECT id FROM production_quotes
      WHERE source_base_token = $1 AND source_table_id = $2 AND feishu_record_id = $3 AND id <> $4
      FOR UPDATE`,
    [baseToken, tableId, recordId, localQuoteId],
  )
  if (!inbound.rows[0]) return
  const inboundId = inbound.rows[0].id
  await client.query(`UPDATE labor_fee_confirmations SET deleted_at = COALESCE(deleted_at, now()), sync_status = 'synced' WHERE production_quote_id = $1`, [inboundId])
  await client.query(`UPDATE supplier_contracts SET deleted_at = COALESCE(deleted_at, now()), sync_status = 'synced' WHERE production_quote_id = $1`, [inboundId])
  await client.query(
    `UPDATE production_quotes
        SET feishu_record_id = NULL, deleted_at = COALESCE(deleted_at, now()), sync_status = 'synced'
      WHERE id = $1`,
    [inboundId],
  )
}

export async function attachNewQuoteRecordId(
  pool: Pool,
  localQuoteId: string,
  recordId: string,
  baseToken: string,
  tableId: string,
) {
  const client = await pool.connect()
  const lockKey = `new_quote:${baseToken}:${tableId}:${recordId}`
  let discard = false
  const attach = async () => {
    const updated = await client.query(
      `UPDATE production_quotes
          SET feishu_record_id = $2,
              payload = jsonb_set(COALESCE(payload, '{}'::jsonb), '{source,record_id}', to_jsonb($2::text), true),
              sync_status = 'synced', last_sync_error = NULL
        WHERE id = $1 AND deleted_at IS NULL
          AND (NULLIF(BTRIM(feishu_record_id), '') IS NULL OR BTRIM(feishu_record_id) = $2)`,
      [localQuoteId, recordId],
    )
    if (updated.rowCount !== 1) throw new Error('new_quote_create_record_conflict')
  }
  try {
    await client.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [lockKey])
    await client.query('BEGIN')
    await retireInboundNewQuote(client, localQuoteId, recordId, baseToken, tableId)
    await client.query('SAVEPOINT attach_new_quote')
    try {
      await attach()
    } catch (error) {
      if (!isUniqueViolation(error)) throw error
      await client.query('ROLLBACK TO SAVEPOINT attach_new_quote')
      await retireInboundNewQuote(client, localQuoteId, recordId, baseToken, tableId)
      await attach()
    }
    await client.query('RELEASE SAVEPOINT attach_new_quote')
    await client.query(`UPDATE labor_fee_confirmations SET sync_status = 'synced' WHERE production_quote_id = $1 AND deleted_at IS NULL`, [localQuoteId])
    await client.query(`UPDATE supplier_contracts SET sync_status = 'synced' WHERE production_quote_id = $1 AND deleted_at IS NULL`, [localQuoteId])
    await enqueuePendingLaborSaveRecords(client, localQuoteId)
    await client.query(
      `INSERT INTO feishu_record_links (entity_type, entity_id, app_token, table_id, record_id, last_event_at, last_sync_error)
       VALUES ('new_quote_source', $1, $2, $3, $4, now(), NULL)
       ON CONFLICT (app_token, table_id, record_id) DO UPDATE SET entity_type = 'new_quote_source', entity_id = EXCLUDED.entity_id,
         last_event_at = now(), last_sync_error = NULL`,
      [localQuoteId, baseToken, tableId, recordId],
    )
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    try { await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [lockKey]) }
    catch { discard = true }
    client.release(discard)
  }
}

export async function createNewQuoteInFeishu(pool: Pool, config: AppConfig, productionQuoteId: string) {
  const baseToken = config.FEISHU_LABOR_CONTRACT_BASE_TOKEN
  const tableId = config.FEISHU_NEW_QUOTE_TABLE_ID
  if (!baseToken || !tableId) throw new Error('feishu_new_quote_base_not_configured')
  const result = await pool.query<CreateQuoteRow>(
    `SELECT id, feishu_record_id, production_record_id, labor_type, labor_status, contract_status, payload,
            source_base_token, source_table_id
       FROM production_quotes
      WHERE id = $1 AND deleted_at IS NULL`,
    [productionQuoteId],
  )
  const row = result.rows[0]
  if (!row) throw new Error('production_quote_not_found')
  if (isRecord(row.payload) && isRecord(row.payload.source) && row.payload.source.increase_sync_target === 'local') {
    throw new Error('local_labor_sync_forbidden')
  }
  const existingRecordId = row.feishu_record_id?.trim()
  if (existingRecordId) return existingRecordId
  await pool.query(`UPDATE production_quotes SET sync_status = 'running', last_sync_error = NULL WHERE id = $1`, [productionQuoteId])
  try {
    const latest = await pool.query<CreateQuoteRow>(
      `SELECT id, feishu_record_id, production_record_id, labor_type, labor_status, contract_status, payload,
              source_base_token, source_table_id
         FROM production_quotes
        WHERE id = $1 AND deleted_at IS NULL`,
      [productionQuoteId],
    )
    const current = latest.rows[0]
    if (!current) throw new Error('production_quote_not_found')
    if (isRecord(current.payload) && isRecord(current.payload.source) && current.payload.source.increase_sync_target === 'local') {
      throw new Error('local_labor_sync_forbidden')
    }
    const currentRecordId = current.feishu_record_id?.trim()
    if (currentRecordId) return currentRecordId
    const created = await createBitableRecord(config, baseToken, tableId, newQuoteCreateFields(current),
      stableFeishuCreateToken('production_quote', productionQuoteId, baseToken, tableId))
    const recordId = created.record_id?.trim()
    if (!recordId) throw new Error('new_quote_create_record_id_missing')
    await attachNewQuoteRecordId(pool, productionQuoteId, recordId, baseToken, tableId)
    return recordId
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 500) : 'new_quote_create_failed'
    await pool.query(`UPDATE production_quotes SET sync_status = 'failed', last_sync_error = $2
      WHERE id = $1 AND deleted_at IS NULL AND NULLIF(BTRIM(feishu_record_id), '') IS NULL`, [productionQuoteId, message]).catch(() => undefined)
    throw error
  }
}
