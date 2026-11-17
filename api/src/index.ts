import '../../shared/load-env.js'
import { loadConfig } from '../../shared/config.js'
import { createApiDbPools, type createDbPool } from '../../shared/db.js'
import { buildApp } from './app.js'
import { ensureFeishuQuoteEventSubscription } from './feishu-events.js'
import { listenForWorkspaceEvents } from './quote-events.js'
import { installRuntimeLifecycle } from '../../shared/runtime-lifecycle.js'
import { registerDesignDevSubmissionRecovery } from './design-dev-submission-recovery.js'

if (process.env.AIBJ_TEST_MODE === '1' || process.env.NODE_ENV === 'test' || process.env.NODE_TEST_CONTEXT) {
  throw new Error('API entrypoint cannot start in a test process.')
}

const runtime = installRuntimeLifecycle('api')
let pool: ReturnType<typeof createDbPool> | null = null
let listenerPool: ReturnType<typeof createDbPool> | null = null
let app: Awaited<ReturnType<typeof buildApp>> | null = null
let shutdownDrain: (() => void) | null = null
let shutdownWaitForDrain: (() => Promise<void>) | null = null
let stopQuoteEventListener: (() => Promise<void>) | null = null
let shuttingDown = false

async function stopEventListeners() {
  const stopQuote = stopQuoteEventListener
  stopQuoteEventListener = null
  await cleanup('API quote event listener cleanup failed', async () => { await stopQuote?.() })
  await cleanup('API listener database pool cleanup failed', async () => { await listenerPool?.end(); listenerPool = null })
}

async function cleanup(label: string, action: () => Promise<void>) {
  try {
    await action()
  } catch (error) {
    runtime.cleanupFailed(label, error)
  }
}

async function start() {
  try {
    runtime.phase('configuration')
    const config = loadConfig()
    if (config.DATABASE_URL) {
      const pools = createApiDbPools(config.DATABASE_URL, config.DB_POOL_MAX, sample => {
        app?.log.warn({ databaseTiming: sample }, 'Slow database phase')
      })
      pool = pools.business
      listenerPool = pools.listener
    }
    if (pool && listenerPool) runtime.watchPool(pool, 'business')
    else if (pool) pool.on('error', () => app?.log.error('Shared database connection lost; reconnecting'))
    runtime.phase('application')
    app = await buildApp(config, pool, {
      registerDrain: (drain) => { shutdownDrain = drain },
      registerDrainWait: (waitForDrain) => { shutdownWaitForDrain = waitForDrain },
      requestShutdown: () => shutdown('internal'),
    })
    await registerDesignDevSubmissionRecovery(app, config, pool)
    if (shuttingDown) return
    runtime.phase('event-listeners')
    if (pool) {
      stopQuoteEventListener = await listenForWorkspaceEvents(listenerPool ?? pool, () => app?.log.error('Workspace event listener failed; reconnecting'))
    }
    if (shuttingDown) return
    runtime.phase('listening')
    await app.listen({ host: config.API_HOST, port: config.API_PORT })
    await ensureFeishuQuoteEventSubscription(config, app.log)
    if (!shuttingDown) runtime.ready()
  } catch (error) {
    runtime.startupFailed(error)
    await cleanup('API event listener cleanup after startup failure failed', async () => { await stopEventListeners() })
    await cleanup('API close after startup failure failed', async () => { await app?.close() })
    await cleanup('API database pool cleanup after startup failure failed', async () => { await pool?.end() })
    process.exitCode = 1
  }
}

async function shutdown(signal: string) {
  if (shuttingDown) return
  shuttingDown = true
  runtime.stopping(signal)
  shutdownDrain?.()
  // Finish startup before closing resources that startup may still be acquiring.
  await startup
  await cleanup('API request drain wait failed', async () => { await shutdownWaitForDrain?.() })
  await cleanup('API event listener shutdown failed', async () => { await stopEventListeners() })
  await cleanup('API server shutdown failed', async () => { await app?.close() })
  await cleanup('API database pool shutdown failed', async () => { await pool?.end() })
  runtime.stopped()
}

process.once('SIGINT', () => void shutdown('SIGINT'))
process.once('SIGTERM', () => void shutdown('SIGTERM'))
const startup = start()
await startup
