import '../shared/load-env.js'
import { randomUUID } from 'node:crypto'
import { Client } from 'pg'

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.')

const leaseSql = `
  WITH candidate AS (
    SELECT id
    FROM jobs
    WHERE available_at <= now()
      AND (
        status IN ('pending', 'retrying')
        OR (status = 'running' AND leased_until IS NOT NULL AND leased_until < now())
      )
      AND (leased_until IS NULL OR leased_until < now())
    ORDER BY available_at, created_at, id
    FOR UPDATE SKIP LOCKED
    LIMIT 1
  )
  UPDATE jobs AS job
  SET status = 'running', attempts = job.attempts + 1,
      leased_until = now() + ($1 * interval '1 millisecond'), lease_owner = $2, last_error = NULL
  FROM candidate
  WHERE job.id = candidate.id
  RETURNING job.id, job.lease_owner`

const marker = `aibj-worker-restart:${randomUUID()}`
const jobId = randomUUID()
const first = new Client({ connectionString: process.env.DATABASE_URL })
const replacement = new Client({ connectionString: process.env.DATABASE_URL })

try {
  await Promise.all([first.connect(), replacement.connect()])
  await first.query(`INSERT INTO jobs (id, job_type, payload) VALUES ($1, 'noop', $2)`, [jobId, { marker }])
  const leased = await first.query<{ id: string; lease_owner: string }>(leaseSql, [100, 'worker-restart-a'])
  if (leased.rows[0]?.id !== jobId) throw new Error('first worker did not lease the probe job')
  await first.end()
  await new Promise((resolve) => setTimeout(resolve, 250))

  const recovered = await replacement.query<{ id: string; lease_owner: string }>(leaseSql, [1_000, 'worker-restart-b'])
  if (recovered.rows[0]?.id !== jobId || recovered.rows[0]?.lease_owner !== 'worker-restart-b') throw new Error('replacement worker did not recover the expired lease')
  const completed = await replacement.query(
    `UPDATE jobs SET status = 'completed', completed_at = now(), leased_until = NULL, lease_owner = NULL WHERE id = $1 AND lease_owner = $2`,
    [jobId, 'worker-restart-b'],
  )
  if (completed.rowCount !== 1) throw new Error('replacement worker could not complete the recovered job')
  const final = await replacement.query<{ status: string; lease_owner: string | null; attempts: number }>('SELECT status, lease_owner, attempts FROM jobs WHERE id = $1', [jobId])
  const row = final.rows[0]
  if (!row || row.status !== 'completed' || row.lease_owner !== null || row.attempts !== 2) throw new Error(`unexpected recovered job state: ${JSON.stringify(row)}`)
  console.info(JSON.stringify({ ok: true, firstOwner: 'worker-restart-a', recoveredBy: 'worker-restart-b', status: row.status, attempts: row.attempts }))
} finally {
  await replacement.query('DELETE FROM jobs WHERE id = $1', [jobId]).catch(() => undefined)
  await first.end().catch(() => undefined)
  await replacement.end().catch(() => undefined)
}
