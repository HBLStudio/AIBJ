import type { Pool } from 'pg'
import { businessRecordModule, type BusinessRecordModule } from '../../shared/business-record-id.js'
import { escapeLikePattern } from '../../shared/workspace-search.js'

const businessRecordPrefixTerm: Record<BusinessRecordModule, RegExp> = {
  quotation: /^bj\d{1,12}$/i,
  production: /^sc\d{1,12}$/i,
  labor: /^gf\d{1,12}$/i,
  contract: /^ht\d{1,12}$/i,
}

const businessRecordDigitsTerm = /^\d{2,12}$/

export function businessRecordIdSql(module: BusinessRecordModule, recordIdSql: string) {
  return `(SELECT bri.business_id FROM business_record_ids bri WHERE bri.module = '${module}' AND bri.record_id = ${recordIdSql})`
}

export function businessRecordIdJoin(alias: string, module: BusinessRecordModule, recordIdSql: string) {
  if (!/^[a-z_][a-z0-9_]*$/.test(alias)) throw new Error('business_record_join_alias_invalid')
  return `LEFT JOIN business_record_ids ${alias} ON ${alias}.module = '${module}' AND ${alias}.record_id = ${recordIdSql}`
}

export function businessRecordIdPrefixSql(
  module: BusinessRecordModule,
  recordIdSql: string,
  term: string,
  addValue: (value: string) => string,
  options?: { allowAnyTerm?: boolean },
) {
  const escaped = escapeLikePattern(term.toUpperCase())
  if (businessRecordPrefixTerm[module].test(term)) {
    return `EXISTS (SELECT 1 FROM business_record_ids bri WHERE bri.module = '${module}' AND bri.record_id = ${recordIdSql} AND bri.business_id LIKE ${addValue(`${escaped}%`)} ESCAPE '\\')`
  }
  if (businessRecordDigitsTerm.test(term) || (options?.allowAnyTerm && /^[a-z0-9]{1,20}$/i.test(term))) {
    return `EXISTS (SELECT 1 FROM business_record_ids bri WHERE bri.module = '${module}' AND bri.record_id = ${recordIdSql} AND bri.business_id LIKE ${addValue(`%${escaped}%`)} ESCAPE '\\')`
  }
  return null
}

export function businessRecordIdExactSql(
  module: BusinessRecordModule,
  recordIdSql: string,
  term: string,
  addValue: (value: string) => string,
) {
  if (!businessRecordPrefixTerm[module].test(term)) return null
  return `EXISTS (SELECT 1 FROM business_record_ids bri WHERE bri.module = '${module}' AND bri.record_id = ${recordIdSql} AND bri.business_id = ${addValue(term.toUpperCase())})`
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
