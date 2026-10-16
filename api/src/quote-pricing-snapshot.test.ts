import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { calculateQuoteCost, normalizeStoredCalculation } from '../../shared/quote-calculation.js'
import { buildApp } from './app.js'
import { resolveQuotePricing } from './quote-pricing.js'

function oldCalculation(goldPrice = '') {
  return calculateQuoteCost('9K', { 材质: '9K', 款式: '素链-项链', 足金金价: goldPrice, 半成品重量: '0.12' }, [])
}

test('normalized snapshots expose the same current inputs used to recalculate amounts', () => {
  const stored = oldCalculation()
  const fields = { 材质: '18K', 款式: '素链-项链', 足金金价: '898.56', 半成品重量: '0.12' }
  const result = normalizeStoredCalculation('18K', stored, fields)

  assert.equal(result.inputs.material, '18K')
  assert.deepEqual(result.inputs.fields, fields)
  assert.deepEqual(result.inputs.rows, stored.inputs.rows)
  assert.ok(result.breakdown.金值 > 0)
  assert.equal(stored.inputs.fields.足金金价, '')
})

test('pricing without initialized details keeps the current gold price in fallback calculation inputs', async () => {
  const pool = {
    query: async (sql: string) => sql.includes('FROM quote_calculations')
      ? { rows: [{ inputs: oldCalculation() }], rowCount: 1 }
      : { rows: [], rowCount: 0 },
  } as unknown as Pick<Pool, 'query'>
  const pricing = await resolveQuotePricing(pool, {
    id: 'quote-id', version: 3, status: 'quote_review',
    payload: { fields: { 材质: '9K', 款式: '素链-项链', 足金金价: '500' } },
  })

  assert.equal(pricing.goldPrice, '500')
  assert.equal(pricing.calculation.inputs.fields.足金金价, '500')
})

for (const goldPrice of ['898.56', '60', '']) {
  test(`pricing save validates the submitted gold price ${goldPrice || '(empty)'} when an old snapshot has no price`, async () => {
    const queries: Array<{ sql: string; values?: unknown[] }> = []
    const quote = {
      id: 'quote-id', status: 'quote_review', version: 3, owner_id: null,
      payload: { fields: { 材质: '9K', 款式: '素链-项链', 足金金价: '500' } },
    }
    const query = async (sql: string, values?: unknown[]) => {
      queries.push({ sql, values })
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_admin', name: '管理员', avatar_url: null, acting_as_role: null, user_id: 'admin-id' }], rowCount: 1 }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'super_admin' }], rowCount: 1 }
      if (sql.includes('FROM quotes q')) return { rows: [quote], rowCount: 1 }
      if (sql.includes('SELECT payload, version, status FROM quotes')) return { rows: [{ payload: quote.payload, version: quote.version, status: quote.status }], rowCount: 1 }
      if (sql.includes('SELECT feishu_record_id FROM quotes')) return { rows: [{ feishu_record_id: 'rec_quote' }], rowCount: 1 }
      if (sql.includes('FROM quote_calculations')) return { rows: [{ inputs: oldCalculation() }], rowCount: 1 }
      return { rows: [], rowCount: 0 }
    }
    const pool = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool
    const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8790', AUTH_SESSION_COOKIE: 'test_session' }), pool)
    try {
      const response = await app.inject({
        method: 'PUT', url: '/api/quotes/quote-id/pricing-inputs',
        headers: { cookie: 'test_session=session-test' }, payload: { goldPrice },
      })

      assert.equal(response.statusCode, goldPrice ? 200 : 400, response.body)
      const writes = queries.filter(({ sql }) => sql.startsWith('UPDATE quotes SET payload'))
      if (!goldPrice) {
        assert.equal(response.json().error, 'quote_gold_price_required')
        assert.equal(writes.length, 0)
        return
      }
      assert.equal(response.json().calculation.inputs.fields.足金金价, goldPrice)
      assert.equal(writes.length, 1)
      const payload = writes[0]!.values![1] as { fields: Record<string, unknown> }
      assert.equal(payload.fields.足金金价, goldPrice)
      const savedCalculation = queries.find(({ sql }) => sql.includes('INSERT INTO quote_calculations'))!.values![3] as ReturnType<typeof calculateQuoteCost>
      assert.equal(savedCalculation.inputs.fields.足金金价, goldPrice)
      assert.equal(queries.some(({ sql }) => sql === 'COMMIT'), true)
    } finally {
      await app.close()
    }
  })
}
