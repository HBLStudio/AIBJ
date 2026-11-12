import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerLegacyRecordRoutes } from './legacy-record-routes.js'
import { LegacyRecordError } from './legacy-record-client.js'

const config = loadConfig({ NODE_ENV: 'test', LEGACY_RECORD_BRIDGE_SECRET: 'test-secret-123456789012345678901234567890' })
for (const kind of ['quote', 'labor']) {
  for (const scenario of ['success', 'logged-out', 'closed-role', 'unrelated', 'deleted', 'outage', 'old-forbidden']) {
    test(`${kind} legacy view: ${scenario} checks current identity and linked visibility before any old read`, async (t) => {
      let reads = 0
      const pool = { query: async (sql: string, values: unknown[]) => {
        if (scenario === 'outage') throw new Error('database_down')
        if (sql.includes('FROM auth_sessions')) return { rows: scenario === 'logged-out' ? [] : [{ union_id: 'union-test', name: '测试', user_id: 'user-test', acting_as_role: null }] }
        if (sql.includes('FROM role_assignments')) return { rows: scenario === 'closed-role' ? [] : [{ code: 'quoter' }] }
        if (sql.includes('legacy_labor_id') || sql.includes("'{fields,旧系统ID}'")) {
          assert.ok(values.includes('recTest'), 'the supplied old ID must be bound as a parameter')
          assert.match(sql, /deleted_at IS NULL/)
          if (kind === 'quote') assert.match(sql, /quote_quoter_access/)
          else { assert.match(sql, /effective_quoter_union_id/); assert.ok(values.includes('union-test')) }
          return { rows: ['unrelated', 'deleted'].includes(scenario) ? [] : [{ id: 'local-only' }] }
        }
        throw new Error('unexpected_query')
      } } as unknown as Pool
      const app = Fastify(); await app.register(cookie)
      await registerLegacyRecordRoutes(app, config, pool, {
        readRecord: async (_config, actualKind, recordId, identity) => {
          reads++; assert.equal(actualKind, kind); assert.equal(recordId, 'recTest'); assert.equal(identity.unionId, 'union-test')
          if (scenario === 'old-forbidden') throw new LegacyRecordError(403, '旧系统未允许当前身份查看这条记录。')
          return { kind: actualKind, recordId, fields: [{ label: 'SKU', value: '0' }], images: [] }
        },
      })
      t.after(() => app.close())
      const response = await app.inject({ url: `/api/legacy-records/${kind}/recTest`, headers: { cookie: 'aibj_session=synthetic-session' } })
      const expected = scenario === 'success' ? 200 : scenario === 'logged-out' ? 401 : scenario === 'closed-role' || scenario === 'old-forbidden' ? 403 : scenario === 'outage' ? 503 : 404
      assert.equal(response.statusCode, expected, response.body)
      assert.equal(reads, ['success', 'old-forbidden'].includes(scenario) ? 1 : 0)
      assert.match(response.headers['cache-control']!, /no-store/)
      assert.doesNotMatch(response.body, /synthetic-session|test-secret|database_down/)
    })
  }
}

test('image requests recheck login and record range, reject invalid IDs and cannot forward arbitrary URLs or writes', async (t) => {
  const app = Fastify(); await app.register(cookie)
  await registerLegacyRecordRoutes(app, config, { query: async () => ({ rows: [] }) } as unknown as Pool)
  t.after(() => app.close())
  assert.equal((await app.inject('/api/legacy-records/labor/recTest/images/token')).statusCode, 401)
  assert.equal((await app.inject('/api/legacy-records/labor/not-a-record')).statusCode, 404)
  assert.equal((await app.inject({ method: 'POST', url: '/api/legacy-records/labor/recTest', payload: { url: 'https://other.invalid' } })).statusCode, 404)
})

test('an unavailable database is not reported as an expired user login', async (t) => {
  const app = Fastify(); await app.register(cookie)
  await registerLegacyRecordRoutes(app, config, null)
  t.after(() => app.close())
  const response = await app.inject('/api/legacy-records/labor/recTest')
  assert.equal(response.statusCode, 503)
  assert.doesNotMatch(response.body, /登录已失效/)
})

for (const changed of ['logout', 'account', 'role', 'visibility']) {
  test(`does not return old data after concurrent ${changed}`, async (t) => {
    let phase = 'initial'
    let images = 0
    const pool = { query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: phase === 'changed' && changed === 'logout' ? [] : [{ union_id: phase === 'changed' && changed === 'account' ? 'union-other' : 'union-test', name: '测试', user_id: 'user-test', acting_as_role: phase === 'changed' && changed === 'role' ? 'boss' : null }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'quoter' }] }
      if (sql.includes("'{fields,旧系统ID}'")) return { rows: phase === 'changed' && changed === 'visibility' ? [] : [{ id: 'local' }] }
      throw new Error('unexpected_query')
    } } as unknown as Pool
    const app = Fastify(); await app.register(cookie)
    await registerLegacyRecordRoutes(app, config, pool, { readImage: async () => {
      images++; phase = 'changed'; return { buffer: Buffer.from('must-not-return'), contentType: 'image/png' }
    } })
    t.after(() => app.close())
    const response = await app.inject({ url: '/api/legacy-records/quote/recTest/images/test-token', headers: { cookie: 'aibj_session=synthetic' } })
    assert.equal(response.statusCode, changed === 'visibility' ? 403 : 401)
    assert.equal(images, 1)
    assert.doesNotMatch(response.body, /must-not-return/)
  })
}
