import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerFeishuAuth } from './feishu-auth.js'

const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'recovery_test', WEB_BASE_URL: 'http://127.0.0.1:5175', FEISHU_APP_ID: 'test-app', FEISHU_APP_SECRET: 'test-secret' })

for (const recovery of ['bound', 'mismatched', 'absent']) {
  test(`login completion uses fixed recovery destination only with ${recovery} state`, async (t) => {
    t.mock.method(globalThis, 'fetch', async (input: unknown) => {
      const url = String(input)
      if (url.includes('app_access_token')) return Response.json({ code: 0, app_access_token: 'synthetic' })
      if (url.includes('/access_token')) return Response.json({ code: 0, data: { access_token: 'synthetic' } })
      return Response.json({ code: 0, data: { union_id: 'synthetic-union', name: '测试用户' } })
    })
    const pool = { query: async (sql: string) => {
      if (sql.includes('DELETE FROM oauth_states')) return { rows: [], rowCount: 1 }
      if (sql.includes('INSERT INTO users')) return { rows: [{ is_active: true }] }
      return { rows: [], rowCount: 1 }
    } } as unknown as Pool
    const app = Fastify()
    await app.register(cookie)
    await registerFeishuAuth(app, config, pool)
    t.after(() => app.close())
    const response = await app.inject({ url: '/api/auth/feishu/callback?state=state-1&code=synthetic',
      headers: { cookie: `recovery_test_oauth_state=state-1${recovery === 'absent' ? '' : `; recovery_test_oauth_recovery=${recovery === 'bound' ? 'state-1' : 'other-state'}`}` } })
    assert.equal(response.statusCode, 302)
    assert.equal(response.headers.location, recovery === 'bound' ? 'http://127.0.0.1:5175/auth/recovered' : config.WEB_BASE_URL)
    assert.equal(response.cookies.find((entry) => entry.name === 'recovery_test_oauth_recovery')?.value, '')
  })
}

test('recovery login start binds temporary marker to state and ordinary login clears it', async (t) => {
  const app = Fastify()
  await app.register(cookie)
  await registerFeishuAuth(app, config, { query: async () => ({ rows: [], rowCount: 1 }) } as unknown as Pool)
  t.after(() => app.close())
  for (const recovery of [true, false]) {
    const response = await app.inject({ url: `/api/auth/feishu/start${recovery ? '?recover=1&returnTo=https://invalid.example' : ''}` })
    const state = new URL(String(response.headers.location)).searchParams.get('state')
    const marker = response.cookies.find((entry) => entry.name === 'recovery_test_oauth_recovery')
    assert.ok(marker)
    assert.equal(marker.value, recovery ? state : '')
    assert.equal(marker.path, '/api/auth/feishu')
    assert.equal(marker.httpOnly, recovery ? true : undefined)
  }
})
