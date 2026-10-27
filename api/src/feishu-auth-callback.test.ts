import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerFeishuAuth } from './feishu-auth.js'

const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'callback_test', WEB_BASE_URL: 'http://127.0.0.1:5175' })

for (const scenario of [
  { name: 'inactive user', mode: 'inactive', status: 403, error: 'user_inactive', fetches: 3 },
  { name: 'state database outage', mode: 'database', status: 502, error: 'feishu_oauth_failed', fetches: 0 },
  { name: 'expired state', mode: 'expired', status: 400, error: 'invalid_oauth_state', fetches: 0 },
  { name: 'provider rejection', mode: 'denied', status: 400, error: 'feishu_authorization_denied', fetches: 0 },
  { name: 'missing code', mode: 'missing-code', status: 400, error: 'invalid_oauth_state', fetches: 0 },
  { name: 'another browser', mode: 'other-browser', status: 400, error: 'invalid_oauth_state', fetches: 0 },
  { name: 'invalid query', mode: 'invalid-query', status: 400, error: 'invalid_oauth_state', fetches: 0 },
  { name: 'token exchange failure', mode: 'exchange', status: 502, error: 'feishu_oauth_failed', fetches: 1 },
  { name: 'successful login', mode: 'success', status: 302, error: undefined, fetches: 3 },
]) {
  test(`OAuth callback clears browser state after ${scenario.name}`, async (t) => {
    const queries: string[] = []
    let fetches = 0
    t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
      fetches += 1
      if (scenario.mode === 'exchange') throw new Error('synthetic_provider_outage')
      const url = String(input)
      if (url.endsWith('/app_access_token/internal')) return Response.json({ code: 0, app_access_token: 'synthetic-app-token' })
      if (url.endsWith('/access_token')) return Response.json({ code: 0, data: { access_token: 'synthetic-user-token' } })
      if (url.endsWith('/user_info')) return Response.json({ code: 0, data: { union_id: 'test-union', name: '测试用户' } })
      throw new Error('unexpected_external_request')
    })
    const pool = { query: async (sql: string) => {
      queries.push(sql)
      if (sql.includes('DELETE FROM oauth_states')) {
        if (scenario.mode === 'database') throw new Error('synthetic_database_outage')
        return { rows: [], rowCount: scenario.mode === 'expired' ? 0 : 1 }
      }
      if (sql.includes('INSERT INTO users')) return { rows: [{ is_active: scenario.mode !== 'inactive' }], rowCount: 1 }
      if (sql.includes('INSERT INTO auth_sessions')) return { rows: [], rowCount: 1 }
      throw new Error('unexpected_database_query')
    } } as unknown as Pool
    const app = Fastify()
    await app.register(cookie)
    await registerFeishuAuth(app, config, pool)
    t.after(() => app.close())
    const params = new URLSearchParams({ state: 'synthetic-state', code: 'synthetic-code' })
    if (scenario.mode === 'denied') params.set('error', 'access_denied')
    if (scenario.mode === 'missing-code') params.delete('code')
    if (scenario.mode === 'invalid-query') params.set('state', 'x'.repeat(201))
    const response = await app.inject({
      method: 'GET', url: `/api/auth/feishu/callback?${params}`,
      headers: { cookie: `callback_test_oauth_state=${scenario.mode === 'other-browser' ? 'other-state' : 'synthetic-state'}` },
    })
    assert.equal(response.statusCode, scenario.status)
    if (scenario.error) assert.equal(response.json().error, scenario.error)
    const cookies = response.cookies
    const cleared = cookies.find((item) => item.name === 'callback_test_oauth_state')
    assert.ok(cleared, 'every callback outcome must expire the browser state')
    assert.equal(cleared.value, '')
    assert.equal(cleared.path, '/api/auth/feishu')
    assert.equal(new Date(cleared.expires!).getTime(), 0)
    assert.equal(fetches, scenario.fetches)
    assert.equal(queries.some((sql) => sql.includes('INSERT INTO auth_sessions')), scenario.mode === 'success')
    assert.equal(cookies.some((item) => item.name === 'callback_test'), scenario.mode === 'success')
  })
}
