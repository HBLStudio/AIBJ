import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { makePng } from '../../shared/test-image-bytes.js'
import { registerProductionHistoryMediaRoute } from './production-order-history-media.js'

const orderId = '8dbd52ce-798c-4a92-9cf8-44a57bdf11e1'
const entryId = 'dfbd52ce-798c-4a92-9cf8-44a57bdf11e2'
const originalImage = makePng(8, 8)
async function fixture(options: { authenticated?: boolean; role?: string; hidden?: boolean; missing?: boolean; failed?: boolean; after?: unknown } = {}) {
  const queries: Array<{ sql: string; values: unknown[] }> = []
  const reads: string[] = []
  const query = async (sql: string, values: unknown[] = []) => {
    queries.push({ sql, values })
    if (sql.includes('FROM auth_sessions')) return { rows: options.authenticated === false ? [] : [{ union_id: 'sales-union', user_id: 'user-1', name: '业务员', acting_as_role: null }] }
    if (sql.includes('SELECT DISTINCT r.code')) return { rows: [{ code: options.role ?? 'sales' }] }
    if (sql.includes('FROM production_orders po')) return { rows: options.hidden || values[0] !== orderId ? [] : [{ id: orderId }] }
    if (sql.includes('FROM audit_logs')) {
      assert.ok(sql.includes("entity_type = 'production_order' AND entity_id = $2"))
      assert.deepEqual(values.slice(1), [orderId])
      return { rows: values[0] !== entryId ? [] : [{ id: entryId, action: 'production_order.fields.save', before_value: { fields: { CAD图: [{ asset_id: 'old-local', name: '原图.png', content_type: 'image/png' }] } }, after_value: options.after ?? { cadImages: [{ file_token: 'remote-file', name: '图纸.pdf' }, { name: '缺少原文件.dxf' }] } }] }
    }
    return { rows: [] }
  }
  const app = Fastify()
  await app.register(cookie)
  await registerProductionHistoryMediaRoute(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', PRODUCTION_WORKSPACE_TEST_ONLY: 'true' }), { query } as unknown as Pool, {
    readLocal: async (_pool, _config, id) => {
      reads.push('local:' + id)
      if (options.missing) return null
      return { buffer: originalImage, contentType: 'image/png', filename: '原图.png' }
    },
    downloadRemote: async (_config, token) => {
      reads.push('remote:' + token)
      if (options.failed) throw new Error('INTERNAL SECRET token')
      return { buffer: Buffer.from('saved-file'), contentType: 'application/pdf' }
    },
  })
  return { app, queries, reads, request: (suffix = 'cadImages/before/0', event = entryId) => app.inject({ method: 'GET', url: '/api/production-workspace/' + orderId + '/history/' + event + '/attachments/' + suffix, headers: { cookie: 'test_session=test' } }) }
}

test('history serves removed local originals and saved remote files from their own snapshots', async (t) => {
  const f = await fixture()
  t.after(() => f.app.close())
  const original = await f.request()
  assert.equal(original.statusCode, 200, original.body)
  assert.deepEqual(original.rawPayload, originalImage)
  assert.equal(original.headers['content-type'], 'image/png')
  assert.equal(original.headers['cache-control'], 'private, max-age=300')
  const updated = await f.request('cadImages/after/0')
  assert.equal(updated.statusCode, 200, updated.body)
  assert.equal(updated.headers['content-type'], 'application/octet-stream')
  assert.match(String(updated.headers['content-disposition']), /^attachment;/)
  assert.equal(updated.body, 'saved-file')
  assert.ok(String(updated.headers['content-disposition']).includes(encodeURIComponent('图纸.pdf')))
  assert.deepEqual(f.reads, ['local:old-local', 'remote:remote-file'])
  const visibility = f.queries.find(({ sql }) => sql.includes('FROM production_orders po'))!
  assert.ok(visibility.sql.includes('po.deleted_at IS NULL'))
  assert.ok(visibility.sql.includes('po.salesperson_union_id = $2'))
  assert.ok(visibility.sql.includes('origin'))
  assert.deepEqual(visibility.values, [orderId, 'sales-union'])
  assert.ok(!f.queries.some(({ sql }) => /^(INSERT|UPDATE|DELETE)/.test(sql)))
})

test('history rejects foreign events unknown fields indices and missing original identifiers before storage', async (t) => {
  const f = await fixture()
  t.after(() => f.app.close())
  for (const suffix of ['supplier/before/0', 'cadImages/after/1', 'cadImages/before/3', 'cadImages/before/-1', 'cadImages/before/0.5', 'cadImages/other/0']) {
    assert.equal((await f.request(suffix)).statusCode, 404, suffix)
  }
  assert.equal((await f.request('cadImages/before/0', 'ffbd52ce-798c-4a92-9cf8-44a57bdf11e2')).statusCode, 404)
  assert.equal((await f.request('cadImages/before/0', 'invalid')).statusCode, 404)
  assert.deepEqual(f.reads, [])
})

test('history media keeps authentication role and row visibility gates including readonly users', async (t) => {
  for (const [options, status] of [[{ authenticated: false }, 401], [{ role: 'purchaser' }, 403], [{ hidden: true }, 404], [{ role: 'production_reader' }, 200], [{ role: 'order_follower' }, 200]] as const) {
    const f = await fixture(options)
    t.after(() => f.app.close())
    assert.equal((await f.request()).statusCode, status)
    if (status !== 200) { assert.deepEqual(f.reads, []); assert.ok(!f.queries.some(({ sql }) => sql.includes('FROM audit_logs'))) }
    if ('role' in options && options.role === 'order_follower') assert.ok(f.queries.find(({ sql }) => sql.includes('FROM production_orders po'))!.sql.includes('po.handler_union_id'))
  }
})

test('missing local history assets never fall back to remote download and errors stay traceable', async (t) => {
  const missing = await fixture({ missing: true })
  const failed = await fixture({ failed: true })
  t.after(() => missing.app.close())
  t.after(() => failed.app.close())
  assert.equal((await missing.request()).statusCode, 404)
  assert.deepEqual(missing.reads, ['local:old-local'])
  const response = await failed.request('cadImages/after/0')
  assert.equal(response.statusCode, 500)
  assert.ok(response.json().requestId)
  assert.ok(!response.body.includes('SECRET'))
})

test('arbitrary URLs in old attachment snapshots never authorize media fetching', async (t) => {
  const f = await fixture({ after: { cadImages: [{ name: '链接.png', url: 'https://untrusted.invalid/file' }] } })
  t.after(() => f.app.close())
  assert.equal((await f.request('cadImages/after/0')).statusCode, 404)
  assert.deepEqual(f.reads, [])
})
