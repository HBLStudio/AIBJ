import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerBusinessRecordIdRoutes } from './business-record-id-routes.js'
import { businessRecordIdSql, readBusinessRecordIds, resolveBusinessRecordId } from './business-record-ids.js'

test('business links resolve before handlers without bypassing authentication or module boundaries', async () => {
  const calls: string[] = []
  const localId = '792a5f7a-0970-4d16-84d6-7de48334dd20'
  const pool = { query: async (sql: string, values: unknown[]) => {
    calls.push(sql)
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_test', name: '测试', user_id: 'user-1' }] }
    if (sql.includes('FROM business_record_ids')) return { rows: String(values[1]).endsWith('0001') ? [{ record_id: localId }] : [] }
    throw new Error('unexpected_query')
  } } as unknown as Pool
  const app = Fastify()
  await app.register(cookie)
  registerBusinessRecordIdRoutes(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const paths = ['/api/quotes/:recordId', '/api/production-workspace/:orderId', '/api/labor-fee-confirmations/:recordId', '/api/supplier-contracts/:recordId']
  for (const path of paths) app.get(path, async (request, reply) => {
    if (!request.cookies.test_session) return reply.code(401).send({ error: 'unauthenticated' })
    return request.params
  })
  app.get('/api/production-orders/defaults', async (request) => request.query)
  app.post('/api/quotes/:recordId/actions', async (_request, reply) => reply.code(403).send({ error: 'quote_forbidden' }))
  try {
    for (const [index, prefix] of ['BJ', 'SC', 'GF', 'HT'].entries()) {
      const path = paths[index].replace(/:[^/]+/, prefix + '202610260001')
      const response = await app.inject({ url: path, headers: { cookie: 'test_session=session' } })
      assert.equal(response.statusCode, 200)
      assert.ok(Object.values(response.json()).includes(localId))
    }
    const before = calls.length
    assert.equal((await app.inject('/api/quotes/BJ202610260001')).statusCode, 401)
    assert.equal(calls.length, before)
    for (const id of ['recLegacy', localId]) {
      const response = await app.inject({ url: '/api/quotes/' + id, headers: { cookie: 'test_session=session' } })
      assert.equal(response.json().recordId, id)
    }
    for (const id of ['SC202610260001', 'BJ202610260002', 'BJ202602300001', 'BJ202610260000']) {
      assert.equal((await app.inject({ url: '/api/quotes/' + id, headers: { cookie: 'test_session=session' } })).statusCode, 404)
    }
    const defaults = await app.inject({ url: '/api/production-orders/defaults?recordId=BJ202610260001', headers: { cookie: 'test_session=session' } })
    assert.equal(defaults.json().recordId, localId)
    assert.equal((await app.inject({ method: 'POST', url: '/api/quotes/BJ202610260001/actions', headers: { cookie: 'test_session=session' } })).statusCode, 403)
  } finally { await app.close() }
})

test('lookup helpers validate identifiers and batch only valid internal UUIDs', async () => {
  let calls = 0
  const pool = { query: async (_sql: string, values: unknown[]) => { calls++; assert.equal(values[0], 'production'); return { rows: [] } } } as unknown as Pool
  assert.equal(await resolveBusinessRecordId(pool, 'production', 'BJ202610260001'), 'BJ202610260001')
  assert.equal(calls, 0)
  assert.equal((await readBusinessRecordIds(pool, 'production', ['rec123', 'invalid'])).size, 0)
  assert.equal(calls, 0)
  assert.equal(await resolveBusinessRecordId(pool, 'production', 'SC202610260001'), 'SC202610260001')
  assert.equal(calls, 1)
  assert.match(businessRecordIdSql('production', 'po.id'), /module = 'production'.*record_id = po.id/)
})
