import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { loadConfig } from '../../shared/config.js'
import { registerDesignDevSubmissionRecovery } from './design-dev-submission-recovery.js'

async function fixture(options: { session?: boolean; role?: string; allowed?: boolean; ids?: string[] | null; fail?: boolean } = {}) {
  const calls: Array<{ sql: string; values: unknown[] }> = []
  const pool = { query: async (sql: string, values: unknown[] = []) => {
    calls.push({ sql, values })
    if (sql.includes('FROM auth_sessions')) return { rows: options.session === false ? [] : [{ union_id: 'self', user_id: 'user-self', name: '本人' }] }
    if (sql.includes('FROM role_assignments')) return {
      rows: options.allowed === false && values.includes('labor.design_dev_order.create')
        ? [] : [{ code: options.role ?? 'design_dev' }],
    }
    if (sql.includes('permission_policies')) return { rows: options.allowed === false ? [] : [{ action_key: 'labor.design_dev_order.create' }] }
    if (sql.includes('FROM design_dev_order_requests')) {
      assert.deepEqual(values, ['original-key', 'self'])
      if (options.fail) throw new Error('synthetic database unavailable')
      return { rows: options.ids === null ? [] : [{ order_ids: options.ids ?? ['saved-1', 'saved-2'] }] }
    }
    throw new Error(`Unexpected query in recovery test: ${sql.slice(0, 40)}`)
  } } as never
  const app = Fastify()
  await app.register(cookie)
  await registerDesignDevSubmissionRecovery(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  return { app, calls, send: (key = 'original-key') => app.inject({
    url: '/api/labor-fee-confirmations/design-dev-orders/submission-result',
    headers: { cookie: 'test_session=synthetic', 'idempotency-key': key },
  }) }
}

for (const [ids, expected] of [
  [['saved-1', 'saved-2'], { state: 'completed', records: [{ orderId: 'saved-1' }, { orderId: 'saved-2' }] }],
  [null, { state: 'absent' }],
  [[], { state: 'pending' }],
] as const) test(`read-only receipt returns ${expected.state} scoped to the original owner`, async () => {
  const { app, calls, send } = await fixture({ ids: ids as string[] | null })
  try {
    const response = await send()
    assert.equal(response.statusCode, 200, response.body)
    assert.deepEqual(response.json(), expected)
    assert.ok(calls.every(({ sql }) => !/\bINSERT|UPDATE|DELETE\b/i.test(sql)))
    assert.equal(response.headers['cache-control'], 'no-store')
  } finally { await app.close() }
})

for (const [name, options, status] of [
  ['expired login', { session: false }, 401],
  ['wrong role', { role: 'sales' }, 403],
  ['disabled permission', { allowed: false }, 403],
  ['database failure', { fail: true }, 503],
] as const) test(`receipt rejects ${name} without leaking a saved result`, async () => {
  const { app, send } = await fixture(options)
  try {
    const response = await send()
    assert.equal(response.statusCode, status, response.body)
    assert.doesNotMatch(response.body, /saved-|synthetic/)
  } finally { await app.close() }
})

test('malformed receipt key cannot query saved submissions', async () => {
  const { app, send, calls } = await fixture()
  try {
    assert.equal((await send('invalid key')).statusCode, 400)
    assert.ok(!calls.some(({ sql }) => sql.includes('FROM design_dev_order_requests')))
  } finally { await app.close() }
})
