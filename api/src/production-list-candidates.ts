import { createHash } from 'node:crypto'
import type { Pool } from 'pg'
import { loadSelectColumnFilterFields } from './list-column-filters.js'

type Candidates = Awaited<ReturnType<typeof loadSelectColumnFilterFields>>
type CandidateInput = Parameters<typeof loadSelectColumnFilterFields>[1]
type Entry = { value: Candidates; expires: number; bytes: number }

// A snapshot is a global, conservative version (including personnel/policy writes).
// A replica's replay can change data without changing this snapshot: never cache there.
export async function productionCandidateVersion(pool: Pool): Promise<string | null> {
  const result = await pool.query<{ version: string; recovery: boolean }>(
    'SELECT pg_current_snapshot()::text AS version, pg_is_in_recovery() AS recovery',
  )
  return productionCandidateVersionFromRow(result.rows[0])
}

export function productionCandidateVersionFromRow(row?: { version?: unknown; recovery?: unknown }): string | null {
  return row?.recovery === false && typeof row.version === 'string' && /^\d+:\d+:(?:\d+(?:,\d+)*)?$/.test(row.version) ? row.version : null
}

export function createProductionCandidateLoader(
  { maxEntries = 32, maxBytes = 2 * 1024 * 1024, now = Date.now } = {},
) {
  const entries = new Map<string, Entry>()
  const poolIds = new WeakMap<Pool, number>()
  let nextPoolId = 0
  let bytes = 0
  const remove = (key: string) => {
    bytes -= entries.get(key)?.bytes ?? 0
    entries.delete(key)
  }
  return async (pool: Pool, authorization: unknown, input: CandidateInput, initialVersion?: Promise<string | null>) => {
    // Caller authenticates and resolves roles/actions/field visibility on EVERY request.
    // Only completed results are shared. No cross-request in-flight authorization.
    // The route obtains the first version in its mandatory filtered-count query:
    // the final fence still saves one query versus the two original option reads.
    const version = initialVersion ? await initialVersion : await productionCandidateVersion(pool)
    if (!poolIds.has(pool)) poolIds.set(pool, ++nextPoolId)
    const key = createHash('sha256').update(JSON.stringify({
      pool: poolIds.get(pool), authorization, version,
      // Include actual SQL/values as a backstop for future predicate changes.
      input: { ...input, fromSqlFor: undefined },
    })).digest('hex')
    for (const [oldKey, entry] of entries) if (entry.expires <= now()) remove(oldKey)
    const hit = version ? entries.get(key) : undefined
    if (hit) {
      if (version === await productionCandidateVersion(pool)) {
        entries.delete(key)
        entries.set(key, hit)
        return structuredClone(hit.value)
      }
      remove(key)
      // A commit between the first snapshot and lookup must refresh THIS response.
      // The fallback is a fresh normal read, never another stale cache lookup.
      return loadSelectColumnFilterFields(pool, input)
    }
    const value = await loadSelectColumnFilterFields(pool, input)
    // Do not store candidates assembled across a concurrent commit or new transaction.
    // A later commit changes the next request's version, including an xip commit.
    if (version) {
      if (version !== await productionCandidateVersion(pool)) return loadSelectColumnFilterFields(pool, input)
      const size = Buffer.byteLength(JSON.stringify(value))
      if (size <= maxBytes && maxEntries > 0) {
        remove(key)
        while (entries.size >= maxEntries || bytes + size > maxBytes) remove(entries.keys().next().value!)
        entries.set(key, { value: structuredClone(value), bytes: size, expires: now() + 30_000 })
        bytes += size
      }
    }
    return value
  }
}
