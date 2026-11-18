import { performance } from 'node:perf_hooks'
import type { Pool } from 'pg'
import { getDbTimingSummary } from '../../shared/db.js'
import { DUE_QUEUE_JOB_SQL } from '../../shared/operations-health.js'
import type { SystemMonitoringSnapshot } from '../../shared/system-monitoring.js'
import { percentile95 } from './runtime-telemetry.js'

type TaskRow = {
  job_type: string; active: number; retrying: number; running: number; paused: number; scheduled: number
  oldest_age_seconds: number | null; completed_5m: number; dead_letter: number; dead_letter_24h: number
}
const laneNames = [
  ['feishu.quote.sync', '珠宝报价读取'],
  ['feishu.new_quote.sync', '工费报价单读取'],
  ['feishu.production_order.sync', '生产资料读取'],
] as const

export async function readMonitoringDatabase(pool: Pool): Promise<Pick<SystemMonitoringSnapshot, 'database' | 'tasks'>> {
  const timing = getDbTimingSummary(pool)
  const database: SystemMonitoringSnapshot['database'] = {
    state: 'unknown', latencyMs: null,
    poolTotal: pool.totalCount ?? 0, poolIdle: pool.idleCount ?? 0, poolWaiting: pool.waitingCount ?? 0,
    poolMax: pool.options?.max ?? 0, totalConnections: null, maxConnections: null, lockWaiters: null, sizeBytes: null,
    waitP95Ms: percentile95(timing?.samples.filter(sample => sample.phase === 'wait').map(sample => sample.durationMs) ?? []),
    queryP95Ms: percentile95(timing?.samples.filter(sample => sample.phase === 'execute').map(sample => sample.durationMs) ?? []),
  }
  const start = performance.now()
  let client
  try {
    client = await pool.connect()
    await client.query('BEGIN READ ONLY')
    await client.query("SET LOCAL statement_timeout = '2000ms'")
    await client.query("SET LOCAL lock_timeout = '200ms'")
    const connectionResult = await client.query<{
      total_connections: number; max_connections: number; lock_waiters: number; size_bytes: string
    }>(`SELECT count(*)::int AS total_connections,
        current_setting('max_connections')::int AS max_connections,
        count(*) FILTER (WHERE wait_event_type = 'Lock' AND datname = current_database())::int AS lock_waiters,
        pg_database_size(current_database())::text AS size_bytes
      FROM pg_stat_activity`)
    const jobsResult = await client.query<TaskRow>(`SELECT job_type,
        count(*) FILTER (WHERE status IN ('pending', 'retrying', 'running') AND ${DUE_QUEUE_JOB_SQL})::int AS active,
        count(*) FILTER (WHERE status = 'retrying' AND ${DUE_QUEUE_JOB_SQL})::int AS retrying,
        count(*) FILTER (WHERE status = 'running' AND ${DUE_QUEUE_JOB_SQL})::int AS running,
        count(*) FILTER (WHERE status IN ('pending', 'retrying', 'running') AND available_at = 'infinity'::timestamptz)::int AS paused,
        count(*) FILTER (WHERE status = 'pending' AND available_at > now() AND available_at <> 'infinity'::timestamptz)::int AS scheduled,
        EXTRACT(EPOCH FROM (now() - min(created_at) FILTER (WHERE status IN ('pending', 'retrying', 'running') AND ${DUE_QUEUE_JOB_SQL})))::int AS oldest_age_seconds,
        count(*) FILTER (WHERE status = 'completed' AND completed_at >= now() - interval '5 minutes')::int AS completed_5m,
        count(*) FILTER (WHERE status = 'dead_letter')::int AS dead_letter,
        count(*) FILTER (WHERE status = 'dead_letter' AND dead_lettered_at >= now() - interval '24 hours')::int AS dead_letter_24h
      FROM jobs GROUP BY job_type`)
    const connections = connectionResult.rows[0]
    if (!connections) throw new Error('missing_connection_summary')
    Object.assign(database, {
      state: Number(connections.lock_waiters) > 0 || database.poolWaiting > 0 ? 'attention' : 'ok',
      latencyMs: performance.now() - start,
      totalConnections: Number(connections.total_connections), maxConnections: Number(connections.max_connections),
      lockWaiters: Number(connections.lock_waiters), sizeBytes: Number(connections.size_bytes),
    })
    const sum = (key: Exclude<keyof TaskRow, 'job_type' | 'oldest_age_seconds'>) =>
      jobsResult.rows.reduce((value, row) => value + Number(row[key] ?? 0), 0)
    const ages = jobsResult.rows.flatMap(row => row.oldest_age_seconds === null ? [] : [Number(row.oldest_age_seconds)]).filter(Number.isFinite)
    return { database, tasks: {
      active: sum('active'), retrying: sum('retrying'), running: sum('running'), paused: sum('paused'), scheduled: sum('scheduled'),
      oldestActiveAgeSeconds: ages.length ? Math.max(0, ...ages) : null,
      completedLast5m: sum('completed_5m'), deadLetter: sum('dead_letter'), deadLetterLast24h: sum('dead_letter_24h'),
      lanes: laneNames.map(([type, label]) => {
        const row = jobsResult.rows.find(item => item.job_type === type)
        return { label, active: Number(row?.active ?? 0), retrying: Number(row?.retrying ?? 0), completedLast5m: Number(row?.completed_5m ?? 0) }
      }),
    } }
  } catch {
    database.state = 'problem'
    database.latencyMs = performance.now() - start
    return { database, tasks: null }
  } finally {
    if (client) {
      let failedRollback = false
      try { await client.query('ROLLBACK') } catch { failedRollback = true }
      client.release(failedRollback)
    }
  }
}
