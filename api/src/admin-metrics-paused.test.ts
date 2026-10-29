import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { buildApp } from './app.js'

test('paused tasks do not appear in active counts, oldest age, inbound backlog or historical leftovers', async () => {
  const queries: string[] = []
  const pool = {
    query: async (sql: string) => {
      queries.push(sql)
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_admin', name: '管理员', avatar_url: null, user_id: 'admin-id' }] }
      if (sql.includes('SELECT DISTINCT r.code') && sql.includes('JOIN permission_policies p')) return { rows: [{ code: 'super_admin' }] }
      if (sql.includes("status <> 'pending' OR available_at <= now()") && sql.includes('GROUP BY status')) return { rows: [] }
      if (sql.includes('FROM jobs GROUP BY status')) return { rows: [{ status: 'pending', count: '1962', oldest_age_seconds: 7200 }, { status: 'retrying', count: '825', oldest_age_seconds: 7200 }] }
      if (sql.includes('FROM outbox_messages GROUP BY status')) return { rows: [] }
      if (sql.includes('FROM inbound_events GROUP BY status')) return { rows: [{ status: 'pending', count: '2498', oldest_age_seconds: 7200 }] }
      if (sql.includes('FROM inbound_events') && sql.includes('NOT EXISTS')) return { rows: [{ count: '2' }] }
      if (sql.includes("COALESCE(NULLIF(left(last_error, 160), ''), 'unknown_error')")) return { rows: [] }
      if (sql.includes("dead_lettered_at >= now() - interval '24 hours'")) return { rows: [{ count: '0' }] }
      if (sql.includes("NULLIF(payload->>'eventId', '') IS NOT NULL")) return { rows: [{ count: '0', oldest_age_seconds: null }] }
      throw new Error('Unexpected metrics query')
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  try {
    const response = await app.inject({ method: 'GET', url: '/api/admin/metrics', headers: { cookie: 'test_session=session-test' } })
    assert.equal(response.statusCode, 200)
    const metrics = response.json()
    assert.equal(metrics.queue.active, 0)
    assert.equal(metrics.queue.retrying, 0)
    assert.equal(metrics.queue.oldestActiveAgeSeconds, null)
    assert.equal(metrics.inbound.livePending, 0)
    assert.equal(metrics.inbound.residual, 2)
    assert.equal(metrics.health.level, 'ok')
    assert.equal(metrics.jobs.byStatus.retrying, 825, 'raw job diagnostics preserve stored tasks')
    const activeQuery = queries.find(sql => sql.includes("status <> 'pending'") && sql.includes('GROUP BY status'))
    const inboundQuery = queries.find(sql => sql.includes("NULLIF(payload->>'eventId', '') IS NOT NULL"))
    assert.ok(activeQuery?.includes("available_at <> 'infinity'::timestamptz"))
    assert.ok(inboundQuery?.includes("available_at <> 'infinity'::timestamptz"))
    assert.ok(queries.some(sql => sql.includes('FROM inbound_events') && sql.includes('NOT EXISTS')))
  } finally {
    await app.close()
  }
})
