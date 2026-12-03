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
  requestId?: string
  route?: string
}
type Options = { onSlow?: (sample: DbTiming) => void; slowMs?: number }
const diagnostics = new WeakMap<Pool, { samples: DbTiming[]; count: number; droppedSlowLogs: number }>()
const queryMetadata = new AsyncLocalStorage<Pick<DbTiming, 'fingerprint' | 'operation'>>()

function getQueryMetadata(query: unknown): Pick<DbTiming, 'fingerprint' | 'operation'> {
  const text = typeof query === 'string' ? query : (query as { text?: unknown } | null)?.text
  const operation = typeof text === 'string' ? /^\s*(SELECT|INSERT|UPDATE|DELETE|BEGIN|COMMIT|ROLLBACK|WITH|LISTEN|UNLISTEN)\b/i.exec(text)?.[1]?.toUpperCase() ?? 'OTHER' : 'OTHER'
  const fingerprint = typeof text === 'string' ? createHash('sha256').update(text).digest('hex').slice(0, 16) : undefined
  return { operation, fingerprint }
}

export function getDbTimingSummary(pool: Pool) {
  const state = diagnostics.get(pool)
  return state ? { ...state, samples: state.samples.map(sample => ({ ...sample })) } : null
}

// Wrap native methods without changing their callback/Promise return conventions.
// pool.query itself is untouched: pg-pool calls this.connect, then client.query.
export function instrumentDbPool(pool: Pool, options: Options = {}) {
  if (diagnostics.has(pool)) return pool
  const state = { samples: [] as DbTiming[], count: 0, droppedSlowLogs: 0 }
  diagnostics.set(pool, state)
  let windowStart = performance.now()
  let logs = 0
  const record = (sample: DbTiming) => {
    state.count++
    if (state.samples.length === 100) state.samples.shift()
    state.samples.push(sample)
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
      const { operation, fingerprint } = getQueryMetadata(args[0])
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
        ...query, ...context,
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
