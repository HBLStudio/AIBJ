import { AsyncLocalStorage, AsyncResource } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import type { Pool, PoolClient } from 'pg'
import { currentRequestContext } from './request-context.js'

export type DbTiming = {
  phase: 'wait' | 'execute'
  durationMs: number
  ok: boolean
  poolTotal?: number
  poolIdle?: number
  poolWaiting?: number
  poolMax?: number
  fingerprint?: string
  operation?: string
  sqlShape?: string
  requestId?: string
  route?: string
}
type Options = { onSlow?: (sample: DbTiming) => void; slowMs?: number }
type QueryMeta = Pick<DbTiming, 'fingerprint' | 'operation'> & { text?: string }
const diagnostics = new WeakMap<Pool, { samples: DbTiming[]; head: number; size: number; count: number; droppedSlowLogs: number }>()
const queryMetadata = new AsyncLocalStorage<QueryMeta>()
const METADATA_CACHE_MAX = 512
const MAX_SQL_SHAPE_LENGTH = 1024
const metadataCache = new Map<string, Pick<DbTiming, 'fingerprint' | 'operation'>>()

/**
 * Redact SQL literals, dollar-quoted blocks, quoted identifiers and comments
 * so slow-query diagnostics remain actionable without leaking business values.
 */
export function redactSqlShape(text: string): string {
  const token = /\s+|--[^\r\n]*|\/\*|[eE]'(?:''|\\[\s\S]|[^'\\])*'|'(?:''|[^'])*'|"(?:""|[^"])*"|\$(?:[a-zA-Z_\u0080-\uFFFF][\w\u0080-\uFFFF]*)?\$|\$\d+|[a-zA-Z_\u0080-\uFFFF][\w$\u0080-\uFFFF]*|0[xX][\da-fA-F_]+|0[oO][0-7_]+|0[bB][01_]+|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d[\d_]*)?|[.,:;()[\]+\-*/%<>=!~&|^#?@]/gy
  let shape = ''
  while (token.lastIndex < text.length && shape.length < MAX_SQL_SHAPE_LENGTH) {
    const match = token.exec(text)
    if (!match) return `${shape.trim()} …`
    const part = match[0]
    if (part === '/*') {
      const boundary = /\/\*|\*\//g
      boundary.lastIndex = token.lastIndex
      let depth = 1
      for (const marker of text.matchAll(boundary)) {
        depth += marker[0] === '/*' ? 1 : -1
        if (depth === 0) { token.lastIndex = marker.index + 2; break }
      }
      if (depth > 0) break
      shape += ' '
    } else if (part.startsWith('$') && part.endsWith('$')) {
      const end = text.indexOf(part, token.lastIndex)
      if (end < 0) return `${shape.trim()} …`
      token.lastIndex = end + part.length
      shape += '?'
    } else if (part.startsWith('--') || /^\s/.test(part)) {
      shape += ' '
    } else if (part.startsWith('"')) {
      shape += '"?"'
    } else if (/^(?:[eE]?['"]|\d|\.\d)/.test(part)) {
      shape += '?'
    } else {
      shape += part
    }
  }
  const compact = shape.trim().replace(/ +/g, ' ')
  return compact.length > MAX_SQL_SHAPE_LENGTH || token.lastIndex < text.length
    ? `${compact.slice(0, MAX_SQL_SHAPE_LENGTH)} …`
    : compact
}

function getQueryMetadata(query: unknown): QueryMeta {
  const text = typeof query === 'string' ? query : (query as { text?: unknown } | null)?.text
  if (typeof text !== 'string') return { operation: 'OTHER', fingerprint: undefined }
  const cached = metadataCache.get(text)
  if (cached) return { ...cached, text }
  const operation = /^\s*(SELECT|INSERT|UPDATE|DELETE|BEGIN|COMMIT|ROLLBACK|WITH|LISTEN|UNLISTEN)\b/i.exec(text)?.[1]?.toUpperCase() ?? 'OTHER'
  const fingerprint = createHash('sha256').update(text).digest('hex').slice(0, 16)
  const entry = { operation, fingerprint }
  if (metadataCache.size >= METADATA_CACHE_MAX) {
    const oldestKey = metadataCache.keys().next().value
    if (oldestKey !== undefined) metadataCache.delete(oldestKey)
  }
  metadataCache.set(text, entry)
  return { ...entry, text }
}

export function getDbTimingSummary(pool: Pool) {
  const state = diagnostics.get(pool)
  if (!state) return null
  const ordered: DbTiming[] = []
  const capacity = state.samples.length
  const start = state.size === capacity ? state.head : 0
  for (let i = 0; i < state.size; i += 1) {
    ordered.push({ ...state.samples[(start + i) % capacity]! })
  }
  return { count: state.count, droppedSlowLogs: state.droppedSlowLogs, samples: ordered }
}

// Wrap native methods without changing their callback/Promise return conventions.
// pool.query itself is untouched: pg-pool calls this.connect, then client.query.
export function instrumentDbPool(pool: Pool, options: Options = {}) {
  if (diagnostics.has(pool)) return pool
  const RING_CAPACITY = 100
  const state = { samples: new Array<DbTiming>(RING_CAPACITY), head: 0, size: 0, count: 0, droppedSlowLogs: 0 }
  diagnostics.set(pool, state)
  let windowStart = performance.now()
  let logs = 0
    const record = (sample: DbTiming) => {
    state.count++
    state.samples[state.head] = sample
    state.head = (state.head + 1) % RING_CAPACITY
    if (state.size < RING_CAPACITY) state.size++
    if (sample.durationMs < (options.slowMs ?? 250) || !options.onSlow) return
    if (performance.now() - windowStart >= 60_000) { windowStart = performance.now(); logs = 0 }
    if (logs++ >= 20) { state.droppedSlowLogs++; return }
    // Observability must never change database success/failure or user callbacks.
    try { options.onSlow({ ...sample }) } catch { /* logging destination unavailable */ }
  }
  const clients = new WeakSet<PoolClient>()
  const wrapClient = (client: PoolClient) => {
    if (clients.has(client)) return
    clients.add(client)
    const query = client.query
    client.query = function (this: PoolClient, ...args: unknown[]) {
      // Query/cursor instances carry a prototype and an event API. Forward these
      // unchanged, including callback Query instances; spreading them loses submit().
      if (args[0] && typeof (args[0] as { submit?: unknown }).submit === 'function') {
        return Reflect.apply(query, this, args)
      }
      const started = performance.now()
      const inherited = queryMetadata.getStore()
      const rawText = typeof args[0] === 'string' ? args[0] : (args[0] as { text?: unknown } | null)?.text
      const { operation, fingerprint } = inherited && inherited.text === rawText
        ? inherited
        : getQueryMetadata(args[0])
      const context = currentRequestContext()
      let finished = false
      const finish = (ok: boolean) => {
        if (finished) return
        finished = true
        record({ phase: 'execute', durationMs: performance.now() - started, ok, operation, fingerprint, ...context })
      }
      const callbackIndex = args.length - 1
      const callback = args[callbackIndex]
      if (typeof callback === 'function') {
        args[callbackIndex] = function (this: unknown, ...values: unknown[]) {
          finish(!values[0])
          return Reflect.apply(callback, this, values)
        }
      } else if (args[0] && typeof args[0] === 'object' && typeof (args[0] as { callback?: unknown }).callback === 'function') {
        // Preserve config callbacks without modifying the caller's config object.
        const config = args[0] as { callback: (...values: unknown[]) => unknown }
        args[0] = { ...config, callback: function (this: unknown, ...values: unknown[]) {
          finish(!values[0])
          return Reflect.apply(config.callback, this, values)
        } }
      }
      let result
      try { result = Reflect.apply(query, this, args) } catch (error) { finish(false); throw error }
      if (result && typeof result.then === 'function') {
        return result.then((value: unknown) => { finish(true); return value }, (error: unknown) => { finish(false); throw error })
      }
      return result
    } as PoolClient['query']
  }
  const connect = pool.connect
  pool.connect = function (this: Pool, ...args: unknown[]) {
    const started = performance.now()
    const context = currentRequestContext()
    const query = queryMetadata.getStore()
    const done = (ok: boolean, client?: PoolClient) => {
      record({
        phase: 'wait', durationMs: performance.now() - started, ok,
        poolTotal: pool.totalCount, poolIdle: pool.idleCount, poolWaiting: pool.waitingCount, poolMax: pool.options.max,
        ...(query ? { operation: query.operation, fingerprint: query.fingerprint } : {}),
        ...context,
      })
      if (client) wrapClient(client)
    }
    const callback = args[0]
    if (typeof callback === 'function') {
      const wrapped = AsyncResource.bind(function (this: unknown, error: Error | undefined, client: PoolClient, release: unknown) {
        done(!error, client)
        return Reflect.apply(callback, this, [error, client, release])
      })
      return Reflect.apply(connect, this, [wrapped])
    }
    let result
    try { result = Reflect.apply(connect, this, args) } catch (error) { done(false); throw error }
    return result.then((client: PoolClient) => { done(true, client); return client }, (error: unknown) => { done(false); throw error })
  } as Pool['connect']
  const poolQuery = pool.query
  pool.query = function (this: Pool, ...args: unknown[]) {
    if (args[0] && typeof (args[0] as { submit?: unknown }).submit === 'function') {
      return Reflect.apply(poolQuery, this, args)
    }
    const metadata = getQueryMetadata(args[0])
    return metadata.fingerprint
      ? queryMetadata.run(metadata, () => Reflect.apply(poolQuery, this, args))
      : Reflect.apply(poolQuery, this, args)
  } as Pool['query']
  return pool
}
