import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { enqueueJob } from './job-enqueue.js'
import { progressDate, validateProgressDate } from './production-progress-rules.js'
import { backfillProgressStarts } from './production-progress-history.js'
import { loadProgressRows } from './production-progress-query.js'
import { queueProgressTarget } from './production-progress-targets.js'
export { PROGRESS_DELIVERY_JOB } from './production-progress-targets.js'

export const PROGRESS_SUMMARY_JOB = 'production.progress.summary'
export function progressConfigured(config: AppConfig) {
  return config.PRODUCTION_PROGRESS_ENABLED && !!config.FEISHU_PRODUCTION_PROGRESS_CHAT_ID && !!config.PRODUCTION_PROGRESS_REQUIREMENTS_SOURCE
}
/** One cheap shared watchdog per worker, including recovery from a startup DB outage. */
export function progressScheduleMaintainer(db: Pick<Pool, 'query'>, config: AppConfig, intervalMs = 60000, isActive = () => true) {
  let nextAt = 0
  return async (now = new Date()) => {
    if (!progressConfigured(config) || now.getTime() < nextAt) return
    nextAt = now.getTime() + intervalMs
    if (!isActive()) return
    await ensureProgressSchedule(db, config, now)
  }
}
export async function ensureProgressSchedule(db: Pick<Pool, 'query'>, config: AppConfig, now = new Date()) {
  if (!progressConfigured(config)) return
  const today = progressDate(now)
  const due = new Date(`${today}T10:00:00+08:00`)
  const dates = now >= due ? [due, new Date(due.getTime() + 86400000)] : [due]
  for (const at of dates) {
    const date = progressDate(at)
    await enqueueJob(db, PROGRESS_SUMMARY_JOB, { summaryDate: date }, { availableAt: at, idempotencyKey: `${PROGRESS_SUMMARY_JOB}:${date}` })
  }
}

export async function summarizeProductionProgress(pool: Pool, config: AppConfig, date: string, now = new Date()) {
  validateProgressDate(date)
  if (!progressConfigured(config)) return { queued: 0 }
  // Schedule tomorrow before doing work, so today's errors cannot stop future days.
  await ensureProgressSchedule(pool, config, now)
  if (date !== progressDate(now) || now < new Date(`${date}T10:00:00+08:00`)) return { queued: 0 }
  // Each batch is bounded. Already examined history is not scanned again daily.
  for (;;) {
    const result = await backfillProgressStarts(pool)
    if (result.checked < 200) break
  }
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`production-progress:${date}`])
    const rows = await loadProgressRows(client, date, config.PRODUCTION_PROGRESS_REQUIREMENTS_SOURCE!)
    const recipients = new Map<string, string[]>()
    for (const row of rows) {
      const list = recipients.get(row.handler) ?? []
      list.push(row.id)
      recipients.set(row.handler, list)
    }
    const targets: Array<{ type: 'union_id' | 'chat_id'; id: string; ids: string[] }> = [...recipients].map(([id, ids]) => ({ type: 'union_id', id, ids }))
    if (rows.length) targets.push({ type: 'chat_id', id: config.FEISHU_PRODUCTION_PROGRESS_CHAT_ID!, ids: rows.map(row => row.id) })
    let queued = 0
    for (const target of targets) {
      if (await queueProgressTarget(client, date, target.type, target.id, target.ids)) queued++
    }
    await client.query('COMMIT')
    return { queued }
  } catch (error) { await client.query('ROLLBACK').catch(() => undefined); throw error }
  finally { client.release() }
}
