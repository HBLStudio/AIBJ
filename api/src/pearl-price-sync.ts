import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { pearlPriceBaseToken, pearlPriceTableId } from '../../shared/config.js'
import {
  applyPearlSourceUnitPrice,
  pearlSourceMatchKeys,
  pearlUnitPriceChanged,
  pearlUnitPriceFromFields,
  type PearlPriceSourceRow,
} from '../../shared/pearl-price-source.js'
import { PEARL_TABLE } from '../../shared/reference-config.js'
import { referencePayloadFields } from '../../shared/reference-data-fields.js'
import { getBitableRecord } from './feishu-base.js'

type Queryable = { query: (sql: string, params?: unknown[]) => Promise<unknown> }

type LocalPearlRow = {
  id: string
  payload: unknown
}

function queryRows<T>(result: unknown) {
  const rows = result && typeof result === 'object' && 'rows' in result ? (result as { rows?: T[] }).rows : undefined
  return rows ?? []
}

function isRecordIdNotFound(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  return /RecordIdNotFound/i.test(message)
}

function payloadFields(payload: unknown) {
  return referencePayloadFields(payload)
}

function payloadSource(payload: unknown) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return {}
  const source = (payload as { source?: unknown }).source
  return source && typeof source === 'object' && !Array.isArray(source) ? source as Record<string, unknown> : {}
}

export function pickPearlPriceSourceRow(fields: Record<string, unknown>): PearlPriceSourceRow | null {
  const price = pearlUnitPriceFromFields(fields)
  if (price == null) return null
  const keys = pearlSourceMatchKeys(fields)
  if (!keys.sourceId && !keys.sku) return null
  return { sourceId: keys.sourceId, sku: keys.sku, price }
}

function matchLocalPearlRows(rows: LocalPearlRow[], source: PearlPriceSourceRow) {
  if (source.sourceId) {
    const bySourceId = rows.filter((row) => pearlSourceMatchKeys(payloadFields(row.payload)).sourceId === source.sourceId)
    if (bySourceId.length) return bySourceId
  }
  if (!source.sku) return []
  return rows.filter((row) => pearlSourceMatchKeys(payloadFields(row.payload)).sku === source.sku)
}

async function loadActivePearlRows(client: Queryable) {
  const result = await client.query(
    `SELECT id, payload
       FROM reference_records
      WHERE category = $1 AND deleted_at IS NULL
      FOR UPDATE`,
    [PEARL_TABLE],
  )
  return queryRows<LocalPearlRow>(result)
}

async function loadMatchingPearlRows(client: Queryable, source: PearlPriceSourceRow) {
  if (source.sourceId) {
    const bySourceId = queryRows<LocalPearlRow>(await client.query(
      `SELECT id, payload
         FROM reference_records
        WHERE category = $1 AND deleted_at IS NULL
          AND payload #>> '{fields,SourceID}' = $2
        FOR UPDATE`,
      [PEARL_TABLE, source.sourceId],
    ))
    if (bySourceId.length) return bySourceId
  }
  if (!source.sku) return []
  return queryRows<LocalPearlRow>(await client.query(
    `SELECT id, payload
       FROM reference_records
      WHERE category = $1 AND deleted_at IS NULL
        AND payload #>> '{fields,新库存SKU}' = $2
      FOR UPDATE`,
    [PEARL_TABLE, source.sku],
  ))
}

async function writePearlPriceOverlay(
  client: Queryable,
  row: LocalPearlRow,
  price: number,
) {
  const currentFields = payloadFields(row.payload)
  if (!pearlUnitPriceChanged(currentFields, price)) return false
  const fields = applyPearlSourceUnitPrice(currentFields, price)
  const payload = { source: payloadSource(row.payload), fields }
  await client.query(
    `UPDATE reference_records
        SET payload = $2::jsonb,
            synced_at = now(),
            updated_at = now()
      WHERE id = $1 AND deleted_at IS NULL`,
    [row.id, JSON.stringify(payload)],
  )
  await client.query(
    `INSERT INTO audit_logs (id, actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
     VALUES ($1, NULL, NULL, 'reference.update', 'reference_record', $2, $3::jsonb, $4::jsonb, 'feishu')`,
    [crypto.randomUUID(), row.id, JSON.stringify(row.payload ?? {}), JSON.stringify(payload)],
  )
  return true
}

export async function overlayPearlUnitPricesFromSourceRows(
  client: Queryable,
  sources: PearlPriceSourceRow[],
) {
  const rows = await loadActivePearlRows(client)
  let updated = 0
  let unmatched = 0
  const seen = new Set<string>()
  for (const source of sources) {
    const matches = matchLocalPearlRows(rows, source).filter((row) => !seen.has(row.id))
    if (!matches.length) {
      unmatched += 1
      continue
    }
    for (const row of matches) {
      seen.add(row.id)
      if (await writePearlPriceOverlay(client, row, source.price)) updated += 1
    }
  }
  return { updated, unmatched, scanned: rows.length }
}

export async function syncPearlPriceFromFeishu(
  pool: Pool,
  config: AppConfig,
  input: { recordId: string; action: 'changed' | 'deleted' },
) {
  if (input.action === 'deleted') return { updated: 0, unmatched: 0, missing: false }
  const baseToken = pearlPriceBaseToken(config)
  const tableId = pearlPriceTableId(config)
  let fields: Record<string, unknown>
  try {
    const record = await getBitableRecord(config, baseToken, tableId, input.recordId)
    fields = record.fields ?? {}
  } catch (error) {
    if (isRecordIdNotFound(error)) return { updated: 0, unmatched: 0, missing: true }
    throw error
  }
  const source = pickPearlPriceSourceRow(fields)
  if (!source) return { updated: 0, unmatched: 0, missing: false }

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const matches = await loadMatchingPearlRows(client, source)
    let updated = 0
    for (const row of matches) {
      if (await writePearlPriceOverlay(client, row, source.price)) updated += 1
    }
    await client.query('COMMIT')
    return { updated, unmatched: matches.length ? 0 : 1, missing: false }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}
