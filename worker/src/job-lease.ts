import type { Pool } from 'pg'

export async function releaseUnstartedJobLease(pool: Pool, jobId: string, workerId: string, retryDelayMs = 0) {
  const result = await pool.query(
    `UPDATE jobs
     SET status = 'retrying',
         attempts = GREATEST(attempts - 1, 0),
         available_at = now() + ($3 * interval '1 millisecond'),
         leased_until = NULL,
         lease_owner = NULL
     WHERE id = $1 AND lease_owner = $2 AND status = 'running'`,
    [jobId, workerId, retryDelayMs],
  )
  return result.rowCount === 1
}
