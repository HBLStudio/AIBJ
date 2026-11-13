import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { registerLaborLinkQuoteRoutes } from './labor-link-quote.js'

async function fixture(change?: 'approved' | 'reassigned' | 'deleted') {
  const state = {
    fields: {} as Record<string, unknown>, version: 1, inTransaction: false,
    outboxes: new Map<string, string>(), jobs: new Set<string>(), writes: 0,
  }
  const query = async (sql: string, params: unknown[] = []) => {
    if (sql === 'BEGIN') state.inTransaction = true
    if (sql === 'COMMIT' || sql === 'ROLLBACK') state.inTransaction = false
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on-test', user_id: 'user-test' }] }
    if (sql.includes('SELECT DISTINCT p.action_key')) return { rows: [{ action_key: 'labor.related_quote.link' }] }
    if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'quoter' }] }
    if (sql.includes('FROM quotes WHERE') && sql.includes('FOR SHARE')) {
      return { rows: [{ payload: {}, feishu_record_id: String(params[0]).replace('local-', '') }] }
    }
    if (sql.includes('FROM quotes q')) return { rows: [{ id: `local-${params[0]}`, feishu_record_id: params[0] }] }
    if (sql.startsWith('SELECT') && sql.includes('FOR UPDATE') && sql.includes('production_quotes')) {
      if (change === 'deleted' || change === 'reassigned') return { rows: [] }
      return { rows: [{
        payload: { fields: { ...state.fields } }, version: state.version,
        labor_status: change === 'approved' ? '审核通过' : '报价处理',
        feishu_record_id: 'rec-labor', quoter_union_id: 'on-test',
      }] }
    }
    if (sql.includes('FROM labor_fee_confirmations')) {
      return { rows: [{
        id: 'labor-test', production_quote_id: 'production-test', feishu_record_id: 'rec-labor',
        fields: { ...state.fields }, labor_status: '报价处理', quoter_union_id: 'on-test',
      }] }
    }
    if (sql.includes('UPDATE production_quotes')) {
      state.fields = (params[1] as { fields: Record<string, unknown> }).fields
      state.writes++
    }
    if (sql.includes('UPDATE labor_fee_confirmations') && sql.includes('version')) state.version++
    if (sql.includes('INSERT INTO outbox_messages')) {
      const key = String(params[3])
      if (state.outboxes.has(key)) return { rows: [] }
      const id = `outbox-${state.outboxes.size + 1}`
      state.outboxes.set(key, id)
      return { rows: [{ id }] }
    }
    if (sql.includes('SELECT id FROM outbox_messages')) return { rows: [{ id: state.outboxes.get(String(params[0])) }] }
    if (sql.includes('INSERT INTO jobs')) state.jobs.add(String(params[2]))
    if (sql.includes('COALESCE(MAX(version)')) return { rows: [{ version: 1 }] }
    return { rows: [], rowCount: 1 }
  }
  const pool = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool
  const app = Fastify()
  await app.register(cookie)
  registerLaborLinkQuoteRoutes(app, { AUTH_SESSION_COOKIE: 'test_session' } as AppConfig, pool)
  const link = (quoteRecordId: string) => app.inject({
    method: 'POST', url: '/api/labor-fee-confirmations/rec-labor/related-quote',
    headers: { cookie: 'test_session=session-test' }, payload: { quoteRecordId },
  })
  return { app, state, link }
}

test('A → B → A creates three deliveries; replaying the current association is a no-op', async () => {
  const { app, state, link } = await fixture()
  try {
    for (const id of ['rec-A', 'rec-B', 'rec-A', 'rec-A']) {
      const response = await link(id)
      assert.equal(response.statusCode, 200, response.body)
    }
    assert.equal(state.outboxes.size, 3)
    assert.equal(state.jobs.size, 3)
    assert.equal(state.writes, 3)
    assert.equal(state.fields.关联报价ID, 'rec-A')
  } finally { await app.close() }
})

for (const change of ['approved', 'reassigned', 'deleted'] as const) {
  test(`association save refuses a target ${change} after initial authorization`, async () => {
    const { app, state, link } = await fixture(change)
    try {
      const response = await link('rec-A')
      assert.equal(response.statusCode, 409, response.body)
      assert.equal(response.json().error, 'labor_status_changed')
      assert.equal(state.writes, 0)
      assert.equal(state.outboxes.size, 0)
    } finally { await app.close() }
  })
}
