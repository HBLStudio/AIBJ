import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { loadConfig } from '../../shared/config.js'
import { listenForQuoteEvents } from './quote-events.js'
import { registerQuoteEventRoutes } from './quote-sse-routes.js'

test('committed roster invalidation reaches authenticated workspaces without exposing supplier data', async () => {
  const connection = Object.assign(new EventEmitter(), {
    query: async () => ({ rows: [] }),
    release: () => undefined,
  })
  const pool = {
    connect: async () => connection,
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on-test', name: '采购员', user_id: 'test-user', avatar_url: null, acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: [] }
      if (sql.includes('SELECT q.id, q.feishu_record_id FROM quotes q')) return { rows: [] }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
  const app = Fastify()
  await app.register(cookie)
  await registerQuoteEventRoutes(app, loadConfig({ NODE_ENV: 'production', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const stop = await listenForQuoteEvents(pool, (error) => { throw error })
  const controller = new AbortController()
  try {
    const address = await app.listen({ host: '127.0.0.1', port: 0 })
    const response = await fetch(`${address}/api/quotes/events`, {
      headers: { cookie: 'test_session=session' }, signal: controller.signal,
    })
    assert.equal(response.status, 200)
    const reader = response.body!.getReader()
    assert.match(new TextDecoder().decode((await reader.read()).value), /event: ready/)
    connection.emit('notification', { channel: 'aibj_quote_updated', payload: JSON.stringify({
      recordId: 'supplier-roster', tableId: '', action: 'supplier_roster_changed',
    }) })
    assert.equal(new TextDecoder().decode((await reader.read()).value), 'event: supplier_roster.updated\ndata: {}\n\n')
    await reader.cancel()
  } finally {
    controller.abort()
    await stop()
    await app.close()
  }
})
