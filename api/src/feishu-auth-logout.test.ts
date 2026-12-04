import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerFeishuAuth } from './feishu-auth.js'

const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'logout_test' })
const actor = { union_id: 'fixture-user', name: '测试业务员', acting_as_role: 'sales' }

test('explicit logout invalidates only the current session and expires its cookies', async (t) => {
  const sessions = new Map([['signed-in', actor], ['other-device', actor]])
  const pool = { query: async (sql: string, values: string[]) => {
    if (sql.startsWith('DELETE FROM auth_sessions')) {
      assert.equal(sql, 'DELETE FROM auth_sessions WHERE id = $1')
      sessions.delete(values[0])
    }
    const user = sql.includes('FROM auth_sessions s') ? sessions.get(values[0]) : null
    return { rows: user ? [user] : [] }
  } } as unknown as Pool
  const app = Fastify()
  t.after(() => app.close())
  await app.register(cookie)
  await registerFeishuAuth(app, config, pool)
  const headers = { cookie: 'logout_test=signed-in' }

  assert.equal((await app.inject({ url: '/api/auth/me', headers })).statusCode, 200)
  const logout = await app.inject({ method: 'POST', url: '/api/auth/logout', headers })
  assert.equal(logout.statusCode, 200)
  assert.deepEqual(logout.json(), { ok: true })
  assert.equal(logout.headers['cache-control'], 'no-store')
  const sessionCookie = logout.cookies.find((entry) => entry.name === 'logout_test')
  assert.equal(sessionCookie?.value, '')
  assert.equal(sessionCookie?.path, '/')
  assert.equal(sessionCookie?.maxAge, 0)
  const after = await app.inject({ url: '/api/auth/me', headers })
  assert.equal(after.statusCode, 401)
  assert.equal(after.headers['cache-control'], 'no-store')
  assert.equal((await app.inject({ url: '/api/auth/me', headers: { cookie: 'logout_test=other-device' } })).statusCode, 200)
  assert.equal((await app.inject({ method: 'POST', url: '/api/auth/logout', headers })).statusCode, 200)
})

for (const failedPool of [null, { query: async () => { throw new Error('storage unavailable') } } as unknown as Pool]) {
  test(`logout retains the session cookie when storage is ${failedPool ? 'failing' : 'unconfigured'}`, async (t) => {
    const app = Fastify()
    t.after(() => app.close())
    await app.register(cookie)
    await registerFeishuAuth(app, config, failedPool)
    const response = await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie: 'logout_test=signed-in' } })
    assert.equal(response.statusCode, 503)
    assert.equal(response.headers['set-cookie'], undefined)
  })
}
