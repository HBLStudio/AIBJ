import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import { SALE_CURRENCIES, isSaleCurrency, type SaleCurrency } from '../../shared/currencies.js'
import type { AppConfig } from '../../shared/config.js'
import { getSessionUser } from './feishu-auth.js'
import { getDataTablePermissions, requireDataTableAccess } from './data-table-permissions.js'

const monthPattern = /^\d{4}-(?:0[1-9]|1[0-2])$/
const rateSchema = z.object({
  currency: z.string().trim().refine((value) => isSaleCurrency(value) && value !== 'CNY', 'currency_invalid'),
  month: z.string().trim().regex(monthPattern, 'month_invalid'),
  rateToRmb: z.number().finite().positive().max(1_000_000),
})

export async function getSaleExchangeRate(pool: Pick<Pool, 'query'>, currency: SaleCurrency, createdAt: Date) {
  if (currency === 'CNY') return { rateToRmb: 1, month: monthForDate(createdAt) }
  const result = await pool.query<{ rate_to_rmb: string }>(
    `SELECT rate_to_rmb::text
       FROM currency_exchange_rates
      WHERE currency = $1
        AND effective_month = to_date(to_char($2::timestamptz AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM'), 'YYYY-MM')
      LIMIT 1`,
    [currency, createdAt],
  )
  const value = Number(result.rows[0]?.rate_to_rmb)
  if (!Number.isFinite(value) || value <= 0) throw Object.assign(new Error('production_order_exchange_rate_missing'), { statusCode: 400 })
  return { rateToRmb: value, month: monthForDate(createdAt) }
}

export function monthForDate(value: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit' }).formatToParts(value)
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${values.year}-${values.month}`
}

export async function canManageExchangeRates(pool: Pick<Pool, 'query'>, unionId: string) {
  return (await getDataTablePermissions(pool, { unionId })).get('汇率维护')?.canEdit ?? false
}

export async function registerExchangeRateRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get('/api/exchange-rates', async (request, reply) => {
    const access = await requireDataTableAccess(request, reply, config, pool, '汇率维护')
    if (!access || !pool) return
    const result = await pool.query<{ id: string; currency: SaleCurrency; effective_month: string; rate_to_rmb: string; created_at: string }>(
      `SELECT id, currency, to_char(effective_month, 'YYYY-MM') AS effective_month,
              rate_to_rmb::text, created_at::text
         FROM currency_exchange_rates ORDER BY effective_month DESC, currency`,
    )
    const managers = access.permission!.canManage ? await pool.query<{ union_id: string; name: string | null }>(
      `SELECT m.union_id, u.name FROM data_table_grants m
         LEFT JOIN users u ON u.feishu_union_id = m.union_id WHERE m.category = '汇率维护' AND m.permission = 'edit' ORDER BY u.name NULLS LAST, m.union_id`,
    ) : { rows: [] }
    return {
      currencies: SALE_CURRENCIES,
      canManage: access.permission!.canEdit,
      canAssignManager: access.permission!.canManage,
      rates: result.rows.map((row) => ({ id: row.id, currency: row.currency, month: row.effective_month, rateToRmb: Number(row.rate_to_rmb), createdAt: row.created_at })),
      managers: managers.rows.map((row) => ({ unionId: row.union_id, name: row.name })),
    }
  })

  app.post('/api/exchange-rates', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    if (!await canManageExchangeRates(pool, session.unionId)) return reply.code(403).send({ error: 'exchange_rate_forbidden' })
    const parsed = rateSchema.safeParse(request.body ?? {})
    if (!parsed.success) return reply.code(400).send({ error: 'exchange_rate_invalid' })
    const month = `${parsed.data.month}-01`
    try {
      const inserted = await pool.query<{ id: string }>(
        `INSERT INTO currency_exchange_rates (currency, effective_month, rate_to_rmb, created_by)
         SELECT $1, $2::date, $3, u.id FROM users u WHERE u.feishu_union_id = $4
         ON CONFLICT (currency, effective_month) DO NOTHING
         RETURNING id`,
        [parsed.data.currency, month, parsed.data.rateToRmb, session.unionId],
      )
      if (!inserted.rows[0]) {
        const existing = await pool.query('SELECT 1 FROM currency_exchange_rates WHERE currency = $1 AND effective_month = $2::date', [parsed.data.currency, month])
        if (existing.rows[0]) return reply.code(409).send({ error: 'exchange_rate_exists' })
        return reply.code(503).send({ error: 'exchange_rate_save_failed' })
      }
      return reply.code(201).send({ ok: true })
    } catch (error) {
      request.log.error({ err: error }, 'Exchange rate save failed')
      return reply.code(503).send({ error: 'exchange_rate_save_failed', requestId: request.id })
    }
  })

  app.put('/api/exchange-rates/managers', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    return reply.code(410).send({ error: 'data_table_permissions_moved' })
  })
}
