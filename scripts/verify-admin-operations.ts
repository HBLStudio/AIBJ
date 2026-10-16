import '../shared/load-env.js'
import { randomUUID } from 'node:crypto'
import { Client } from 'pg'
import { loadConfig } from '../shared/config.js'
import { createDbPool } from '../shared/db.js'
import { buildApp } from '../api/src/app.js'

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.')

const config = loadConfig()
const client = new Client({ connectionString: process.env.DATABASE_URL })
const pool = createDbPool(process.env.DATABASE_URL, 6)
const userId = randomUUID()
const unionId = `on_verify_admin_ops_${randomUUID()}`
const sessionId = `verify-admin-ops-${randomUUID()}`
const jobId = randomUUID()
const outboxId = randomUUID()

try {
  await client.connect()
  await client.query(
    `INSERT INTO users (id, feishu_union_id, name, is_active)
     VALUES ($1, $2, 'admin-operations-probe', true)`,
    [userId, unionId],
  )
  await client.query(
    `INSERT INTO role_assignments (user_id, role_id)
     SELECT $1, id FROM roles WHERE code = 'super_admin'`,
    [userId],
  )
  await client.query(
    `INSERT INTO auth_sessions (id, union_id, name, expires_at)
     VALUES ($1, $2, 'admin-operations-probe', now() + interval '10 minutes')`,
    [sessionId, unionId],
  )
  await client.query(
    `INSERT INTO outbox_messages (id, topic, aggregate_type, aggregate_id, payload, status, last_error, processed_at)
     VALUES ($1, 'verify.admin.ops', 'quote', $2, $3, 'dead_letter', 'probe failure', now())`,
    [outboxId, userId, { probe: true }],
  )
  await client.query(
    `INSERT INTO jobs (id, job_type, payload, status, attempts, max_attempts, last_error, dead_lettered_at)
     VALUES ($1, 'verify.admin.ops', $2, 'dead_letter', 5, 5, 'probe failure', now())`,
    [jobId, { outboxId }],
  )

  const app = await buildApp(config, pool)
  try {
    const headers = { cookie: `${config.AUTH_SESSION_COOKIE}=${sessionId}` }
    const metrics = await app.inject({ method: 'GET', url: '/api/admin/metrics', headers })
    if (metrics.statusCode !== 200 || Number(metrics.json().jobs?.byStatus?.dead_letter ?? 0) < 1) throw new Error(`metrics probe failed: ${metrics.statusCode} ${metrics.body}`)
    const listed = await app.inject({ method: 'GET', url: '/api/admin/dead-letter-jobs?limit=10', headers })
    if (listed.statusCode !== 200 || !listed.json().jobs?.some((job: { id?: string }) => job.id === jobId)) throw new Error(`dead-letter list probe failed: ${listed.statusCode} ${listed.body}`)
    const retried = await app.inject({ method: 'POST', url: `/api/admin/jobs/${jobId}/retry`, headers })
    if (retried.statusCode !== 200 || retried.json().jobId !== jobId) throw new Error(`dead-letter retry probe failed: ${retried.statusCode} ${retried.body}`)
    const state = await app.inject({ method: 'GET', url: `/api/admin/jobs/${jobId}`, headers })
    if (state.statusCode !== 200 || state.json().status === 'dead_letter' || state.json().outboxStatus === 'dead_letter') throw new Error(`job state probe failed: ${state.statusCode} ${state.body}`)
  } finally {
    await app.close()
  }

  const state = await client.query<{ job_status: string; outbox_status: string; attempts: number }>(
    `SELECT j.status AS job_status, o.status AS outbox_status, j.attempts
     FROM jobs j JOIN outbox_messages o ON o.id = $2 WHERE j.id = $1`,
    [jobId, outboxId],
  )
  const row = state.rows[0]
  if (!row || row.job_status !== 'pending' || row.outbox_status !== 'pending' || row.attempts !== 0) throw new Error(`retry state did not reset attempts: ${JSON.stringify(row)}`)
  console.info(JSON.stringify({ ok: true, metricsStatus: 200, listStatus: 200, retryStatus: 200, stateStatus: 200, jobStatus: row.job_status, outboxStatus: row.outbox_status, attempts: row.attempts }))
} finally {
  await client.query('DELETE FROM jobs WHERE id = $1', [jobId]).catch(() => undefined)
  await client.query('DELETE FROM outbox_messages WHERE id = $1', [outboxId]).catch(() => undefined)
  await client.query('DELETE FROM auth_sessions WHERE id = $1', [sessionId]).catch(() => undefined)
  await client.query('DELETE FROM role_assignments WHERE user_id = $1', [userId]).catch(() => undefined)
  await client.query('DELETE FROM users WHERE id = $1', [userId]).catch(() => undefined)
  await client.end().catch(() => undefined)
  await pool.end().catch(() => undefined)
}
