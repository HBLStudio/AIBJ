import '../../shared/load-env.js'
import { loadConfig } from '../../shared/config.js'
import { createDbPool } from '../../shared/db.js'
import { buildApp } from './app.js'
import { ensureFeishuQuoteEventSubscription } from './feishu-events.js'
import { listenForPreRecognitionEvents } from './pre-recognition-events.js'
import { listenForQuoteEvents } from './quote-events.js'

if (process.env.AIBJ_TEST_MODE === '1' || process.env.NODE_ENV === 'test' || process.env.NODE_TEST_CONTEXT) {
  throw new Error('API entrypoint cannot start in a test process.')
}

const config = loadConfig()
const pool = config.DATABASE_URL ? createDbPool(config.DATABASE_URL, config.DB_POOL_MAX) : null
let shutdownDrain: (() => void) | null = null
let shutdownWaitForDrain: (() => Promise<void>) | null = null
const app = await buildApp(config, pool, {
  registerDrain: (drain) => { shutdownDrain = drain },
  registerDrainWait: (waitForDrain) => { shutdownWaitForDrain = waitForDrain },
  requestShutdown: () => shutdown('internal'),
})
let stopQuoteEventListener: (() => Promise<void>) | null = null
let stopPreRecognitionEventListener: (() => Promise<void>) | null = null
let shuttingDown = false

async function stopEventListeners() {
  const stopQuote = stopQuoteEventListener
  const stopPreRecognition = stopPreRecognitionEventListener
  stopQuoteEventListener = null
  stopPreRecognitionEventListener = null
  await stopQuote?.()
  await stopPreRecognition?.()
}

async function cleanup(label: string, action: () => Promise<void>) {
  try {
    await action()
  } catch (error) {
    app.log.error({ err: error }, label)
  }
}

async function start() {
  try {
    if (pool) {
      stopQuoteEventListener = await listenForQuoteEvents(pool, (error) => app.log.error({ err: error }, 'Quote event listener failed'))
      stopPreRecognitionEventListener = await listenForPreRecognitionEvents(pool, (error) => app.log.error({ err: error }, 'Pre-recognition event listener failed'))
    }
    await app.listen({ host: config.API_HOST, port: config.API_PORT })
    await ensureFeishuQuoteEventSubscription(config, app.log)
  } catch (error) {
    app.log.error(error)
    await cleanup('API event listener cleanup after startup failure failed', async () => { await stopEventListeners() })
    await cleanup('API close after startup failure failed', async () => { await app.close() })
    await cleanup('API database pool cleanup after startup failure failed', async () => { await pool?.end() })
    process.exitCode = 1
  }
}

async function shutdown(signal: string) {
  if (shuttingDown) return
  shuttingDown = true
  shutdownDrain?.()
  app.log.info({ signal }, 'Shutting down API')
  await cleanup('API request drain wait failed', async () => { await shutdownWaitForDrain?.() })
  await cleanup('API event listener shutdown failed', async () => { await stopEventListeners() })
  await cleanup('API server shutdown failed', async () => { await app.close() })
  await cleanup('API database pool shutdown failed', async () => { await pool?.end() })
}

process.once('SIGINT', () => void shutdown('SIGINT'))
process.once('SIGTERM', () => void shutdown('SIGTERM'))
await start()
