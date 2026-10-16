import { Pool, type PoolConfig } from 'pg'

export function createDbPool(connectionString: string, max = 10) {
  const options: PoolConfig = {
    connectionString,
    max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 30_000,
  }
  return new Pool(options)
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
