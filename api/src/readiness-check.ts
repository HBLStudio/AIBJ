import type { Pool } from 'pg'
import { checkDb } from '../../shared/db.js'

const poolCounts = (pool: Pool) => ({ total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount })

export async function checkReadiness(pool: Pool, logger: { warn: (fields: object, message: string) => void }) {
  const before = poolCounts(pool)
  const database = await checkDb(pool)
  if (!database.ok || database.latencyMs >= 1000) {
    // Record queue pressure without clients, SQL, request headers or credentials.
    logger.warn({ event: 'readiness_database_slow_or_failed', ok: database.ok, latencyMs: database.latencyMs, poolBefore: before, poolAfter: poolCounts(pool) }, 'Database readiness probe was slow or failed')
  }
  return database
}
