import assert from 'node:assert/strict'
import test from 'node:test'
import { convertSalePriceToRmb } from '../../shared/currencies.js'
import { getSaleExchangeRate, monthForDate } from './exchange-rates.js'

test('sale exchange rate uses the production creation month in Shanghai', async () => {
  const calls: unknown[][] = []
  const pool = { query: async (_sql: string, values: unknown[]) => { calls.push(values); return { rows: [{ rate_to_rmb: '7.12345678' }] } } } as never
  const createdAt = new Date('2026-09-30T16:30:00.000Z')
  const rate = await getSaleExchangeRate(pool, 'USD', createdAt)
  assert.equal(monthForDate(createdAt), '2026-10')
  assert.deepEqual(rate, { rateToRmb: 7.12345678, month: '2026-10' })
  assert.deepEqual(calls[0], ['USD', createdAt])
  assert.equal(convertSalePriceToRmb(10, rate.rateToRmb), 71.23)
})

test('CNY sale price uses a fixed one-to-one conversion without a rate query', async () => {
  let queried = false
  const pool = { query: async () => { queried = true; return { rows: [] } } } as never
  assert.deepEqual(await getSaleExchangeRate(pool, 'CNY', new Date('2026-10-24T00:00:00Z')), { rateToRmb: 1, month: '2026-10' })
  assert.equal(queried, false)
})

test('missing monthly rate blocks creation instead of falling back to a live rate', async () => {
  const pool = { query: async () => ({ rows: [] }) } as never
  await assert.rejects(getSaleExchangeRate(pool, 'AUD', new Date('2026-10-01T00:00:00Z')), /production_order_exchange_rate_missing/)
})
