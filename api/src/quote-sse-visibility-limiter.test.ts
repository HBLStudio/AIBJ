import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerQuoteEventRoutes } from './quote-sse-routes.js'
import { listenForQuoteEvents } from './quote-events.js'

test('SSE shares a bounded database read limit across snapshot and event reads on all connections', async () => {
  const client = Object.assign(new EventEmitter(), {
    query: async () => ({ rows: [] }), release: () => undefined,
  })
  let activeReads = 0
  let maxActiveReads = 0
  let snapshotCount = 0
  let quoteReadCount = 0
  let releaseReads!: () => void
  let releaseSnapshots!: () => void
  const readsReleased = new Promise<void>(resolve => { releaseReads = resolve })
  const snapshotsReleased = new Promise<void>(resolve => { releaseSnapshots = resolve })
  const pool = {
    connect: async () => client,
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'test-union', user_id: 'test-user', name: '测试', acting_as_role: null }] }
      if (sql.includes('FROM role_assignments') || sql.includes('FROM permission_policies p')) return { rows: [{ code: 'super_admin', role_code: 'super_admin' }] }
      if (sql.includes('FROM quotes q')) {
        const snapshot = sql.includes('SELECT q.id, q.feishu_record_id')
        if (snapshot) snapshotCount += 1
        else quoteReadCount += 1
        activeReads += 1
        maxActiveReads = Math.max(maxActiveReads, activeReads)
        try {
          await (snapshot ? snapshotsReleased : readsReleased)
          const aliases = { id: '11111111-1111-1111-1111-111111111111', feishu_record_id: 'rec-test' }
          return { rows: [snapshot ? aliases : {
            ...aliases, status: 'business_confirmation', payload: { fields: { 客户名称: '受限客户' } },
            created_at: new Date(), updated_at: new Date(),
          }] }
        } finally { activeReads -= 1 }
      }
      if (sql.includes('quote_calculations')) return { rows: [{}] }
      throw new Error(`unexpected_database_query: ${sql}`)
    },
  } as unknown as Pool
  const app = Fastify()
  await app.register(cookie)
  await registerQuoteEventRoutes(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'sse_test', DB_POOL_MAX: '4' }), pool)
  const stop = await listenForQuoteEvents(pool, error => { throw error })
  const address = await app.listen({ host: '127.0.0.1', port: 0 })
  const controllers = Array.from({ length: 3 }, () => new AbortController())
  const readers: Array<ReadableStreamDefaultReader<Uint8Array>> = []
  try {
    const responses = await Promise.all(controllers.map(controller => fetch(`${address}/api/quotes/events`, {
      headers: { cookie: 'sse_test=synthetic-session' }, signal: controller.signal,
    })))
    for (const response of responses) {
      assert.equal(response.status, 200)
      readers.push(response.body!.getReader())
    }
    assert.equal(snapshotCount, 2, 'initialization must share the two available realtime read slots')
    assert.equal(quoteReadCount, 0, 'snapshot reads are not single-event reads')
    releaseSnapshots()
    for (const reader of readers) assert.match(new TextDecoder().decode((await reader.read()).value), /event: ready/)
    assert.equal(snapshotCount, 3)
    client.emit('notification', { channel: 'aibj_quote_updated', payload: JSON.stringify({ recordId: 'rec-test', action: 'updated' }) })
    for (let attempt = 0; attempt < 100 && quoteReadCount < 2; attempt += 1) await new Promise<void>(resolve => setImmediate(resolve))
    assert.equal(quoteReadCount, 2)
    assert.equal(maxActiveReads, 2)
  } finally {
    releaseSnapshots()
    releaseReads()
    for (const controller of controllers) controller.abort()
    await Promise.all(readers.map(reader => reader.cancel().catch(() => undefined)))
    await stop()
    await app.close()
  }
})
