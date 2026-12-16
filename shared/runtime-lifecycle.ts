import { randomUUID } from 'node:crypto'
import { writeSync } from 'node:fs'
import type { EventEmitter } from 'node:events'
import { sanitizeLogValue, serializeError } from './log-safety.js'

function diagnosticError(error: unknown) {
  // Unknown thrown objects can contain entire database clients or request bodies.
  if (!(error instanceof Error)) return { type: typeof error }
  try {
    const safe = serializeError(error)
    // Inline modules put percent-encoded source in stack frame URLs; ordinary
    // credential redaction cannot safely inspect that source. Omit it entirely.
    const bounded = (value: string, max: number) => value.replace(/data:[^\r\n]*/gi, '[inline source omitted]').slice(0, max)
    return {
      type: bounded(safe.type, 160), message: bounded(safe.message, 2_000),
      stack: bounded(safe.stack, 12_000),
      ...(safe.code ? { code: bounded(safe.code, 64) } : {}),
    }
  } catch { return { type: 'UnreadableError' } }
}

// Use synchronous stderr: a fatal exit must leave evidence before Node closes pipes.
// Never serialize pools/clients, environment, request bodies or command arguments.
export function installRuntimeLifecycle(service: 'api' | 'worker') {
  const runId = randomUUID()
  const startedAt = Date.now()
  let phase = 'startup'
  let stopComplete = false
  let failed = false
  let terminating = false
  const release = process.env.AIBJ_RELEASE_ID
  const releaseId = release && /^[A-Za-z0-9._-]{1,128}$/.test(release) ? release : null
  const emit = (event: string, extra: Record<string, unknown> = {}) => {
    try {
      writeSync(2, `${JSON.stringify(sanitizeLogValue({
        timestamp: new Date().toISOString(), scope: 'runtime', service, runId,
        pid: process.pid, nodeVersion: process.version, releaseId,
        event, phase, uptimeMs: Date.now() - startedAt, ...extra,
      }))}\n`)
    } catch {
      // A closed/full logging destination cannot make a fatal process healthy.
      failed = true
      process.exitCode = 1
    }
  }
  const fatal = (origin: string, error: unknown, extra: Record<string, unknown> = {}): never => {
    if (!terminating) {
      terminating = true
      failed = true
      emit('fatal', { origin, error: diagnosticError(error), ...extra })
    }
    // Do not run asynchronous cleanup on a potentially corrupt process or return
    // to the event loop. The existing supervisor is responsible for recovery.
    process.exit(1)
  }
  process.on('uncaughtException', (error, origin) => fatal(origin, error))
  process.on('unhandledRejection', (error) => fatal('unhandledRejection', error))
  process.on('exit', (code) => {
    const expected = stopComplete && !failed
    const exitCode = code || (expected ? 0 : 1)
    process.exitCode = exitCode
    emit('exit', { exitCode, expected, memory: process.memoryUsage() })
  })
  emit('starting')
  return {
    fatal: (error: unknown) => fatal('runtime_failure', error),
    phase: (next: string) => { phase = next },
    ready: () => { phase = 'ready'; emit('ready') },
    stopping: (reason: string) => { phase = 'stopping'; emit('stopping', { reason }) },
    stopped: () => {
      stopComplete = true
      phase = 'stopped'
      emit('stopped')
      setTimeout(() => {
        const resources: Record<string, number> = {}
        for (const type of process.getActiveResourcesInfo()) resources[type] = (resources[type] ?? 0) + 1
        emit('exit_pending', { resources })
      }, 5_000).unref()
    },
    startupFailed: (error: unknown) => {
      failed = true
      process.exitCode = 1
      emit('startup_failed', { error: diagnosticError(error) })
    },
    cleanupFailed: (step: string, error: unknown) => {
      failed = true
      process.exitCode = 1
      emit('cleanup_failed', { step, error: diagnosticError(error) })
    },
    watchPool: (pool: Pick<EventEmitter, 'on'>, poolName: 'business' | 'notification-lock') => {
      // Idle pg pool errors otherwise become an unhandled error event including
      // a raw client dump. Retain only the error and terminate with safe evidence.
      pool.on('error', (error: Error) => fatal('database_pool_error', error, { pool: poolName }))
    },
  }
}
