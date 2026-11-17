import { Pool, type PoolConfig } from 'pg'
import { instrumentDbPool, type DbTiming } from './db-timing.js'
export { getDbTimingSummary } from './db-timing.js'

export function createDbPool(connectionString: string, max = 10, onSlow?: (sample: DbTiming) => void) {
  const options: PoolConfig = {
    connectionString,
    max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 30_000,
  }
  return instrumentDbPool(new Pool(options), { onSlow })
}

export function createApiDbPools(connectionString: string, totalMax = 10, onSlow?: (sample: DbTiming) => void) {
  if (!Number.isInteger(totalMax) || totalMax < 1) throw new Error('Invalid database connection budget')
  const listener = totalMax > 1 ? createDbPool(connectionString, 1, onSlow) : null
  const business = createDbPool(connectionString, totalMax - (listener ? 1 : 0), onSlow)
  // At budget=1 LISTEN shares the idle business connection, with no checkout.
  if (!listener) business.options.idleTimeoutMillis = 0
  return { business, listener }
}

export async function checkDb(pool: Pool) {
  const startedAt = Date.now()
  try {
    await pool.query('SELECT 1')
    return { ok: true, latencyMs: Date.now() - startedAt }
  } catch (error) {
    return { ok: false, latencyMs: Date.now() - startedAt, error: error instanceof Error ? error.message : 'database_check_failed' }
  }
}
