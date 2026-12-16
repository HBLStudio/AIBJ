import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { TEST_RECORD_OWNER_UNION_ID } from '../../shared/test-records.js'
import { registerQuoteEventRoutes } from '../src/quote-sse-routes.js'
import { registerQuoteListRoutes } from '../src/quote-list-routes.js'
import { listenForQuoteEvents } from '../src/quote-events.js'

export const targetId = '11111111-1111-4111-8111-111111111111'
export const blockerId = '22222222-2222-4222-8222-222222222222'

export function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}

export async function settle() {
  for (let attempt = 0; attempt < 30; attempt += 1) await new Promise<void>(resolve => setImmediate(resolve))
}

export async function quoteListSseFixture() {
  let visible = false
  let deleted = false
  let testRecord = false
  let listFails = false
  let selectionExtra = false
  let listGate: Promise<void> | undefined
  let eventGate: Promise<void> | undefined
  let snapshots = 0
  let eventReads = 0
  let listReads = 0
  let databaseReads = 0
  const row = (id: string, own: boolean) => ({
    id, feishu_record_id: id === targetId ? 'rec-target' : 'rec-blocker',
    owner_id: own ? 'review-user' : 'unrelated-user', status: 'business_confirmation',
    deleted_at: deleted ? new Date() : null,
    payload: { ...(testRecord ? { testRecordOwnerUnionId: TEST_RECORD_OWNER_UNION_ID } : {}), fields: { 客户名称: '并发复核客户' } },
    created_at: new Date(), updated_at: new Date(),
  })
  const client = Object.assign(new EventEmitter(), { query: async () => ({ rows: [] }), release: () => undefined })
  const pool = {
    connect: async () => client,
    query: async (sql: string, values: unknown[] = []) => {
      databaseReads += 1
      if (sql.includes('FROM auth_sessions')) return { rows: [{
        union_id: values[0] === 'other' ? 'on-other' : TEST_RECORD_OWNER_UNION_ID,
        user_id: values[0] === 'other' ? 'other-user' : 'review-user',
        acting_as_role: values[0] === 'acting' ? 'sales' : null,
      }] }
      if (sql.includes('FROM personnel_workspace_scopes')) return { rows: [] }
      if (sql.includes('FROM role_assignments') || sql.includes('FROM permission_policies p')) return { rows: [{ code: 'sales', role_code: 'sales', workspace: 'quotation' }] }
      if (sql.startsWith('SELECT q.id, q.feishu_record_id')) {
        snapshots += 1
        return { rows: [] }
      }
      if (sql.includes('JOIN quote_list_positions quote_position') || sql.includes(' AS selection_cursor FROM quotes q')) {
        listReads += 1
        const selection = sql.includes(' AS selection_cursor ')
        const rows = visible && !deleted ? selection
          ? [{ id: 'rec-target', selection_cursor: targetId }, ...(selectionExtra ? [{ id: 'rec-blocker', selection_cursor: blockerId }] : [])]
          : [row(targetId, true)] : []
        await listGate
        if (listFails) throw new Error('synthetic_list_failure')
        return { rows }
      }
      if (sql.includes('FROM quotes q') && sql.includes('q.id::text = $1')) {
        eventReads += 1
        if (values[0] === blockerId) await eventGate
        return { rows: [row(values[0] === blockerId ? blockerId : targetId, values[0] !== blockerId && visible)] }
      }
      if (sql.startsWith('SELECT COUNT(*)::text AS total')) return { rows: [{ total: visible ? '1' : '0' }] }
      if (sql.includes('quote_calculations')) return { rows: [{}] }
      return { rows: [] }
    },
  } as unknown as Pool
  type Request = {
    query: Record<string, string>; cookies: Record<string, string>; raw: EventEmitter
    log: { warn: () => void; error: () => void }
  }
  const request = (query: Record<string, string> = {}, identity = 'self'): Request => ({
    query, cookies: { review_test: identity }, raw: Object.assign(new EventEmitter(), { aborted: false, socket: { destroyed: false } }), log: { warn: () => undefined, error: () => undefined },
  })
  function response() {
    const writes: string[] = []
    const raw = Object.assign(new EventEmitter(), {
      writableEnded: false, destroyed: false,
      writeHead: () => undefined, flushHeaders: () => undefined,
      write: (text: string) => { writes.push(text) },
      end() { this.writableEnded = true; this.emit('close') },
    })
    return {
      raw, writes, statusCode: 200, hijack: () => undefined,
      code(status: number) { this.statusCode = status; return this },
      send(body: unknown) { return body },
    }
  }
  type Reply = ReturnType<typeof response>
  const routes = new Map<string, (request: Request, reply: Reply) => Promise<unknown>>()
  const connections = new Set<{ end: () => void }>()
  const app = {
    get: (url: string, handler: (request: Request, reply: Reply) => Promise<unknown>) => { routes.set(url, handler) },
    __aibjSseConnections: connections,
  } as unknown as FastifyInstance
  const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'review_test' })
  await registerQuoteEventRoutes(app, config, pool)
  await registerQuoteListRoutes(app, config, pool)
  const stop = await listenForQuoteEvents(pool, error => { throw error })
  const streams: Reply[] = []
  return {
    setVisible: (value: boolean) => { visible = value },
    setDeleted: (value: boolean) => { deleted = value },
    setTest: (value: boolean) => { testRecord = value },
    setListFails: (value: boolean) => { listFails = value },
    setSelectionExtra: (value: boolean) => { selectionExtra = value },
    setListGate: (gate?: Promise<void>) => { listGate = gate },
    setEventGate: (gate?: Promise<void>) => { eventGate = gate },
    stats: () => ({ snapshots, eventReads, listReads, databaseReads }),
    open: async (scope = '', identity = 'self') => {
      const reply = response()
      streams.push(reply)
      await routes.get('/api/quotes/events')!(request({ scope }, identity), reply)
      assert.equal(reply.statusCode, 200)
      assert.match(reply.writes.join(''), /event: ready/)
      reply.writes.length = 0
      return {
        text: () => reply.writes.join(''),
        clear: () => { reply.writes.length = 0 },
        close: () => reply.raw.end(),
      }
    },
    list: (query: Record<string, string> = {}, identity = 'self') => {
      const req = request(query, identity)
      const reply = response()
      const result = routes.get('/api/quotes')!(req, reply) as Promise<{
        quotes?: Array<{ localId: string }>; ids?: string[]; error?: string
      }>
      return { result, abort: () => req.raw.emit('aborted'), disconnect: () => reply.raw.end() }
    },
    emit: (id = targetId, localOnly = false) => client.emit('notification', {
      channel: 'aibj_quote_updated',
      payload: JSON.stringify({ localId: id, recordId: localOnly ? '' : id === targetId ? 'rec-target' : 'rec-blocker', action: 'updated' }),
    }),
    close: async () => { for (const stream of streams) stream.raw.end(); await stop() },
  }
}
