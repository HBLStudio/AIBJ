import type { Pool } from 'pg'
import { businessRecordModule, type BusinessRecordModule } from '../../shared/business-record-id.js'

export function businessRecordIdSql(module: BusinessRecordModule, recordIdSql: string) {
  return `(SELECT bri.business_id FROM business_record_ids bri WHERE bri.module = '${module}' AND bri.record_id = ${recordIdSql})`
}

export async function resolveBusinessRecordId(pool: Pick<Pool, 'query'>, module: BusinessRecordModule, value: string) {
  if (businessRecordModule(value) !== module) return value
  const result = await pool.query<{ record_id: string }>('SELECT record_id FROM business_record_ids WHERE module = $1 AND business_id = $2', [module, value])
  return result.rows[0]?.record_id ?? value
}

export async function readBusinessRecordIds(pool: Pick<Pool, 'query'>, module: BusinessRecordModule, ids: string[]) {
  const valid = [...new Set(ids.filter((id) => /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)))]
  if (!valid.length) return new Map<string, string>()
  const result = await pool.query<{ record_id: string; business_id: string }>('SELECT record_id, business_id FROM business_record_ids WHERE module = $1 AND record_id = ANY($2::uuid[])', [module, valid])
  return new Map(result.rows.map((row) => [row.record_id, row.business_id]))
}
