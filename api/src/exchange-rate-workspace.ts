import type { Pool } from 'pg'
import { EXCHANGE_RATE_CATEGORY, EXCHANGE_RATE_COLUMNS, EXCHANGE_RATE_CURRENCIES, EXCHANGE_RATE_MONTH_FIELD } from '../../shared/exchange-rate-workspace.js'
import { canManageExchangeRates } from './exchange-rates.js'
import { ReferenceDataError } from './reference-data-error.js'
import { enqueueReferenceWrite, REFERENCE_RECORD_COLUMNS, toPublicRecordWithNames, type Queryable, type ReferenceActor, type ReferenceRecordRow } from './reference-data-shared.js'

// 复用通用列表、筛选、重复判断及审计查询，仅切换读取来源。
export function exchangeRateWorkspaceReader(pool: Queryable): Queryable {
  return {
    query: ((sql: string, values?: unknown[]) => pool.query(
      sql.replace(/\breference_records\b/g, 'currency_exchange_rate_workspace_records'), values,
    )) as Queryable['query'],
  }
}

export function parseExchangeRateWorkspaceFields(input: unknown) {
  const fail = (): never => { throw new ReferenceDataError('exchange_rate_invalid', 400) }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return fail()
  const fields = input as Record<string, unknown>
  if (Object.keys(fields).some((key) => !EXCHANGE_RATE_COLUMNS.includes(key))) return fail()
  const month = fields[EXCHANGE_RATE_MONTH_FIELD]
  if (typeof month !== 'string' || !/^(?!0000)\d{4}-(?:0[1-9]|1[0-2])$/.test(month)) return fail()
  const rates: Array<{ currency: string; rate: number }> = []
  for (const currency of EXCHANGE_RATE_CURRENCIES) {
    const raw = fields[`${currency}汇率`]
    if (raw == null || raw === '') continue
    if (typeof raw !== 'number' && typeof raw !== 'string') return fail()
    const text = String(raw).trim()
    if (!/^\d+(?:\.\d{1,8})?$/.test(text)) return fail()
    const rate = Number(text)
    if (!Number.isFinite(rate) || rate <= 0 || rate > 1_000_000) return fail()
    rates.push({ currency, rate })
  }
  if (!rates.length) return fail()
  return { month, rates }
}

export async function createExchangeRateWorkspaceRecord(pool: Pool, input: { fields: unknown; actor: ReferenceActor }) {
  const unionId = input.actor.unionId
  if (!unionId || !await canManageExchangeRates(pool, unionId)) throw new ReferenceDataError('exchange_rate_forbidden', 403)
  const { month, rates } = parseExchangeRateWorkspaceFields(input.fields)
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`exchange-rate:${month}`])
    const user = await client.query<{ id: string }>('SELECT id FROM users WHERE feishu_union_id = $1 AND is_active = true', [unionId])
    if (!user.rows[0]) throw new ReferenceDataError('exchange_rate_forbidden', 403)
    const before = await client.query<ReferenceRecordRow>(
      `SELECT ${REFERENCE_RECORD_COLUMNS} FROM currency_exchange_rate_workspace_records WHERE business_id = $1`, [month],
    )
    for (const { currency, rate } of rates) {
      await client.query(
        `INSERT INTO currency_exchange_rates (currency, effective_month, rate_to_rmb, created_by)
         VALUES ($1, $2::date, $3, $4)`, [currency, `${month}-01`, rate, user.rows[0].id],
      )
    }
    const result = await client.query<ReferenceRecordRow>(
      `SELECT ${REFERENCE_RECORD_COLUMNS} FROM currency_exchange_rate_workspace_records WHERE business_id = $1`, [month],
    )
    const row = result.rows[0]
    if (!row || row.category !== EXCHANGE_RATE_CATEGORY) throw new Error('exchange_rate_save_failed')
    await enqueueReferenceWrite(client, row.id, { ...input.actor, userId: user.rows[0].id },
      before.rows.length ? 'reference.update' : 'reference.create', before.rows[0]?.payload ?? {}, row.payload, { writeToFeishu: false })
    const record = await toPublicRecordWithNames(client, row)
    await client.query('COMMIT')
    return record
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    if (error && typeof error === 'object' && 'code' in error && error.code === '23505') {
      throw new ReferenceDataError('exchange_rate_exists', 409)
    }
    throw error
  } finally {
    client.release()
  }
}
