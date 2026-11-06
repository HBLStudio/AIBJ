import type { Pool, PoolClient } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { updateBitableRecord } from '../../api/src/feishu-base.js'
import { laborFieldsFingerprint, pickFeishuNewQuoteUpdateFields } from '../../api/src/labor-fields.js'
import { payloadFields } from '../../api/src/new-quote-fields.js'
import { optionalPayloadString, requiredPayloadString } from './job-payload.js'

type LocalQuote = { id: string; payload: unknown; deleted_at: Date | string | null }

async function loadQuote(client: PoolClient, config: AppConfig, recordId: string, quoteId?: string, lock = false) {
  // An attached destination is authoritative; source_* still describes the row's provenance.
  // Older imported rows without a link must match the configured destination through source_*.
  const result = await client.query<LocalQuote>(
    `SELECT pq.id, pq.payload, pq.deleted_at FROM production_quotes pq
       LEFT JOIN feishu_record_links link
         ON link.app_token = $3 AND link.table_id = $4 AND link.record_id = $1
      WHERE pq.feishu_record_id = $1 AND ($2::uuid IS NULL OR pq.id = $2)
        AND (
          (link.entity_type = 'new_quote_source' AND link.entity_id = pq.id)
          OR (link.id IS NULL AND pq.source_base_token = $3 AND pq.source_table_id = $4)
        )
      ${lock ? 'FOR UPDATE OF pq' : ''}`,
    [recordId, quoteId ?? null, config.FEISHU_LABOR_CONTRACT_BASE_TOKEN, config.FEISHU_NEW_QUOTE_TABLE_ID],
  )
  const row = result.rows[0]
  if (!row || row.deleted_at) throw new Error('new_quote_update_record_not_found')
  return row
}

function currentWriteFields(row: LocalQuote, keys: string[]) {
  const fields = payloadFields(row.payload)
  // An absent field is not evidence that an old job's value is still valid.
  return pickFeishuNewQuoteUpdateFields(Object.fromEntries(keys.map((key) => [key, fields[key] ?? null])))
}

async function hasUndeliveredUpdates(client: PoolClient, recordId: string, jobId: string) {
  const result = await client.query<{ pending: boolean }>(
    `SELECT (
       EXISTS (SELECT 1 FROM outbox_messages
                WHERE topic = 'feishu.new_quote.update' AND payload->>'recordId' = $1
                  AND status NOT IN ('completed', 'archived'))
       OR EXISTS (SELECT 1 FROM jobs
                   WHERE job_type = 'feishu.new_quote.update' AND payload->>'recordId' = $1
                     AND id::text <> $2 AND NOT (payload ? 'outboxId')
                     AND status NOT IN ('completed', 'archived'))
     ) AS pending`,
    [recordId, jobId],
  )
  return result.rows[0]?.pending !== false
}

export async function handleNewQuoteUpdate(
  pool: Pool,
  config: AppConfig,
  jobId: string,
  payload: Record<string, unknown>,
) {
  const recordId = requiredPayloadString(payload, 'recordId', 'new_quote_update_record_id_missing')
  if (!payload.fields || typeof payload.fields !== 'object' || Array.isArray(payload.fields)) {
    throw new Error('new_quote_update_fields_invalid')
  }
  const baseToken = config.FEISHU_LABOR_CONTRACT_BASE_TOKEN
  const tableId = config.FEISHU_NEW_QUOTE_TABLE_ID
  if (!baseToken || !tableId) throw new Error('feishu_new_quote_base_not_configured')
  const keys = Object.keys(pickFeishuNewQuoteUpdateFields(payload.fields as Record<string, unknown>))
  const quoteId = optionalPayloadString(payload, 'productionQuoteId')
  const outboxId = optionalPayloadString(payload, 'outboxId')
  const lockKey = `new_quote:${baseToken}:${tableId}:${recordId}`
  const client = await pool.connect()
  let locked = false
  let transaction = false
  let discard = false
  try {
    // Share the inbound lock so reading and applying remote echoes cannot race delivery.
    await client.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [lockKey])
    locked = true
    const original = await loadQuote(client, config, recordId, quoteId)
    const fields = currentWriteFields(original, keys)
    if (keys.length) await updateBitableRecord(config, baseToken, tableId, recordId, fields)

    await client.query('BEGIN')
    transaction = true
    const current = await loadQuote(client, config, recordId, quoteId, true)
    if (laborFieldsFingerprint(currentWriteFields(current, keys)) !== laborFieldsFingerprint(fields)) {
      throw new Error('new_quote_changed_during_sync')
    }
    if (outboxId) {
      await client.query(
        `UPDATE outbox_messages SET status = 'completed', last_error = NULL, processed_at = now()
          WHERE id = $1 AND topic = 'feishu.new_quote.update' AND payload->>'recordId' = $2
            AND status IN ('pending', 'retrying', 'running')`,
        [outboxId, recordId],
      )
    }
    // Holding the parent row prevents a concurrent local save from having its pending state cleared.
    if (!await hasUndeliveredUpdates(client, recordId, jobId)) {
      await client.query("UPDATE production_quotes SET sync_status = 'synced' WHERE id = $1", [current.id])
      await client.query("UPDATE labor_fee_confirmations SET sync_status = 'synced' WHERE production_quote_id = $1 AND deleted_at IS NULL", [current.id])
      await client.query("UPDATE supplier_contracts SET sync_status = 'synced' WHERE production_quote_id = $1 AND deleted_at IS NULL", [current.id])
    }
    await client.query('COMMIT')
    transaction = false
  } catch (error) {
    if (transaction) await client.query('ROLLBACK').catch(() => { discard = true })
    throw error
  } finally {
    if (locked && !discard) {
      try { await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [lockKey]) }
      catch { discard = true }
    }
    client.release(discard)
  }
}
