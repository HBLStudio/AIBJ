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
  SET status = 'running',
      attempts = job.attempts + 1,
      leased_until = now() + ($1 * interval '1 millisecond'),
      lease_owner = $2,
      last_error = NULL
  FROM candidate
  WHERE job.id = candidate.id
  RETURNING job.id, job.lease_owner`

const staleFailureSql = `
  UPDATE jobs
  SET status = $3,
      available_at = now(),
      leased_until = NULL,
      lease_owner = NULL,
      last_error = $2
  WHERE id = $1 AND lease_owner = $4`

const staleCompletionSql = `
  UPDATE jobs
  SET status = 'completed', completed_at = now(), leased_until = NULL, lease_owner = NULL
  WHERE id = $1 AND lease_owner = $2 AND status = 'running'`

const marker = `aibj-worker-concurrency:${randomUUID()}`
const clients = [new Client({ connectionString: process.env.DATABASE_URL }), new Client({ connectionString: process.env.DATABASE_URL })]
const jobId = randomUUID()

try {
  await Promise.all(clients.map((client) => client.connect()))
  await clients[0].query(
    `INSERT INTO jobs (id, job_type, payload) VALUES ($1, 'noop', $2)`,
    [jobId, { marker }],
  )

  const leaseResults = await Promise.all(clients.map((client, index) => client.query<{ id: string; lease_owner: string }>(
    leaseSql,
    [60_000, `worker-check-${index}`],
  )))
  const leased = leaseResults.flatMap((result) => result.rows)
  if (leased.length !== 1 || leased[0]?.id !== jobId) {
    throw new Error(`expected exactly one worker lease, got ${leased.length}`)
  }

  const owner = leased[0].lease_owner
  const ownerClient = clients[owner.endsWith('-0') ? 0 : 1]
  const replacementOwner = owner.endsWith('-0') ? 'worker-check-1' : 'worker-check-0'
  await clients[0].query('UPDATE jobs SET lease_owner = $2 WHERE id = $1', [jobId, replacementOwner])
  const staleFailure = await ownerClient.query(
    staleFailureSql,
    [jobId, 'stale_worker_failure', 'retrying', owner],
  )
  if (staleFailure.rowCount !== 0) throw new Error('stale worker changed a job it no longer owns')
  const staleCompletion = await ownerClient.query(staleCompletionSql, [jobId, owner])
  if (staleCompletion.rowCount !== 0) throw new Error('stale worker completed a job it no longer owns')

  const current = await clients[0].query<{ status: string; lease_owner: string }>(
    'SELECT status, lease_owner FROM jobs WHERE id = $1',
    [jobId],
  )
  const row = current.rows[0]
  if (row?.status !== 'running' || row.lease_owner !== replacementOwner) {
    throw new Error('replacement worker lease was not preserved')
  }
  console.info(JSON.stringify({ ok: true, leasedWorkers: [owner], staleFailureRows: staleFailure.rowCount, staleCompletionRows: staleCompletion.rowCount, finalOwner: row.lease_owner }))
} finally {
  await clients[0].query('DELETE FROM jobs WHERE id = $1', [jobId]).catch(() => undefined)
  await Promise.all(clients.map((client) => client.end().catch(() => undefined)))
}
