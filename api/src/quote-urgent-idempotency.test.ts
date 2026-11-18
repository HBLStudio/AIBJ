import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { buildApp } from './app.js'

test('repeated urgent returns success without another quota charge or side effects', async (t) => {
  let used = 0
  const firstUrgentAt = new Date('2026-11-11T01:00:00Z')
  let urgentAt: Date | null = null
  const writes: string[] = []
  const quote = {
    id: 'quote-id', owner_id: 'sales-id', feishu_record_id: null, status: 'quote_review', version: 1,
    payload: { fields: { 业务员: [{ id: 'on_sales' }], 报价员: [{ id: 'on_quoter' }] } },
  }
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_sales', user_id: 'sales-id', name: '业务员', avatar_url: null, acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'sales' }] }
      if (sql.includes('FROM permission_policies')) return { rows: [{ '?column?': 1 }] }
      if (sql.includes('SELECT q.id, q.owner_id')) return { rows: [{ ...quote, urgent_at: urgentAt }] }
      if (sql.includes('FROM audit_logs')) return { rows: [{ id: 'urgent-audit' }] }
      if (sql.startsWith('INSERT')) {
        writes.push(sql)
        return { rows: [{ id: 'notification-id' }] }
      }
      throw new Error(`Unexpected pool query: ${sql}`)
    },
    connect: async () => ({
      query: async (sql: string) => {
        if (/FROM (auth_sessions|role_assignments|permission_policies)/.test(sql)) return pool.query(sql)
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] }
        if (sql.includes('SELECT status, payload, version')) return { rows: [{ ...quote, urgent_at: urgentAt }] }
        if (sql.includes('SELECT value FROM system_settings')) return { rows: [{ value: 2 }] }
        writes.push(sql)
        if (sql.includes('INSERT INTO quote_urgent_daily_usage')) {
          return used < 2 ? { rows: [{ used_count: String(++used) }] } : { rows: [] }
        }
        if (sql.includes('UPDATE quotes SET urgent_at')) urgentAt = firstUrgentAt
        return { rows: [], rowCount: 1 }
      },
      release: () => undefined,
    }),
  } as unknown as Pool
  const app = await buildApp(loadConfig({
    NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8790', AUTH_SESSION_COOKIE: 'test_session',
  }), pool)
  t.after(() => app.close())
  const request = () => app.inject({
    method: 'POST', url: '/api/quotes/quote-id/actions',
    headers: { cookie: 'test_session=test-session' }, payload: { action: 'urgent' },
  })
  assert.equal((await request()).statusCode, 200)
  const firstWrites = [...writes]
  assert.equal(used, 1)
  assert.equal(urgentAt, firstUrgentAt)
  for (let retry = 0; retry < 3; retry++) {
    const response = await request()
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(response.json().alreadyUrgent, true)
    assert.equal(response.json().auditId, null)
    assert.equal(used, 1)
    assert.equal(urgentAt, firstUrgentAt)
    assert.deepEqual(writes, firstWrites)
  }
})
