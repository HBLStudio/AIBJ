import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { loadConfig } from '../../shared/config.js'
import { registerLaborSyncRoutes } from './labor-sync-routes.js'

for (const [change, expectedError] of [
  [{ labor_status: '老板审核' }, 'labor_status_changed'],
  [{ labor_status: '审核通过' }, 'labor_status_changed'],
  [{ quoter_union_id: 'other-union' }, 'labor_status_changed'],
  [null, 'labor_status_changed'],
  [{ payload: { fields: { 材质: '铜', 款式: '吊坠' } } }, 'labor_sync_material_style_mismatch'],
  [{ payload: { fields: { 材质: 'S925', 款式: '戒指' } } }, 'labor_sync_material_style_mismatch'],
] as const) {
  test(`sync HTTP returns 409 after initial check: ${JSON.stringify(change)}`, async () => {
    const calls: string[] = []
    const fields = { 材质: 'S925', 款式: '吊坠' }
    const query = async (sql: string, params: unknown[] = []) => {
      calls.push(sql)
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'actor-union', user_id: 'user-id' }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'quoter' }] }
      if (sql.includes('FOR UPDATE OF pq, l')) {
        const target = { payload: { fields }, labor_status: '报价处理', quoter_union_id: 'actor-union', ...change }
        const invisible = sql.includes('pq.effective_quoter_union_id = $3') && target.quoter_union_id !== params[2]
        return { rows: change === null || invisible ? [] : [target] }
      }
      if (sql.includes('SELECT l.id,') && sql.includes('FROM labor_fee_confirmations')) return { rows: [{
        id: params[0], production_quote_id: `pq-${params[0]}`, fields,
        labor_status: '报价处理', quoter_union_id: 'actor-union',
      }] }
      if (sql.includes('SELECT l.production_quote_id FROM labor_fee_confirmations')) return {
        rows: [{ production_quote_id: `pq-${params[0]}` }],
      }
      if (sql.includes('FOR SHARE OF pq, l')) return { rows: [{ payload: { fields } }] }
      if (sql.includes('FROM labor_detail_sets')) return { rows: [] }
      if (sql.includes('SELECT payload FROM production_quotes')) return { rows: [{ payload: { fields } }] }
      if (sql.includes('COALESCE(MAX(version)')) return { rows: [{ version: 1 }] }
      return { rows: [], rowCount: 0 }
    }
    const pool = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool
    const app = Fastify()
    await app.register(cookie)
    registerLaborSyncRoutes(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), pool)
    try {
      const response = await app.inject({
        method: 'POST', url: '/api/labor-fee-confirmations/target/sync-apply',
        headers: { cookie: 'test_session=test-only' }, payload: { sourceRecordId: 'source' },
      })
      assert.equal(response.statusCode, 409, response.body)
      assert.equal(response.json().error, expectedError)
      assert.equal(calls.some((sql) => /^(INSERT|UPDATE)/.test(sql)), false)
      assert.equal(calls.at(-1), 'ROLLBACK')
    } finally {
      await app.close()
    }
  })
}
