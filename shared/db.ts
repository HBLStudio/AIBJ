import { Pool, type PoolClient, type PoolConfig } from 'pg'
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

/**
 * Execute work inside a PostgreSQL transaction with connection-error tracking
 * and safe rollback. Discards the pooled client if rollback fails or a
 * connection error occurred during checkout, preventing poisoned clients from
 * returning to the pool.
 */
export async function withTransaction<T>(
  pool: Pick<Pool, 'connect'>,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect()
  let discard = false
  const onError = () => { discard = true }
  client.on?.('error', onError)
  try {
    await client.query('BEGIN')
    const result = await fn(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    try {
      await client.query('ROLLBACK')
    } catch {
      discard = true
    }
    throw error
  } finally {
    client.removeListener?.('error', onError)
    client.release(discard)
  }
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
