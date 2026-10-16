import type { Pool } from 'pg'

export async function withJobExecutionLock(
  pool: Pool,
  job: { id: string; job_type: string; payload: unknown },
  execute: () => Promise<void>,
) {
  if (!job.job_type.startsWith('feishu.notification.')) {
    await execute()
    return true
  }
  const payload = job.payload && typeof job.payload === 'object' ? job.payload as Record<string, unknown> : {}
  const notificationId = typeof payload.notificationId === 'string' ? payload.notificationId : job.id
  const key = `notification-execution:${notificationId}`
  const client = await pool.connect()
  let locked = false
  let discard = false
  try {
    const result = await client.query<{ locked: boolean }>('SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS locked', [key])
    locked = result.rows[0]?.locked === true
    if (!locked) return false
    await execute()
    return true
  } finally {
    if (locked) {
      try { await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [key]) }
      catch { discard = true }
    }
    client.release(discard)
  }
}
