import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { requireSuperAdmin, sendAdminAccessError } from './admin-access.js'
import { isContactUserEmployed, listEmployedContactUsers, lookupContactUser, type ContactUser } from './feishu-contact.js'
import { PersonnelRoleError, setPersonnelEmployment } from './personnel-role.js'
import { clearDepartedSupplierPurchaser } from './supplier-purchaser-departure.js'

export const CONTACT_SYNC_JOB_TYPE = 'feishu.contact.sync'
export const CONTACT_SYNC_INTERVAL_MS = 24 * 60 * 60 * 1000

export type ContactSyncResult = {
  employed: number
  hired: number
  restored: number
  departed: number
  skipped: number
  updated: number
  supplierPurchasersCleared: number
}

export type ContactSyncStatus = {
  status: string
  running: boolean
  nextRunAt: string | null
  lastRunAt: string | null
  lastError: string | null
  lastResult: ContactSyncResult | null
}

type Queryable = { query: Pool['query'] }

type LocalUserRow = {
  id: string
  union_id: string
  name: string
  avatar_url: string | null
  is_active: boolean
}

type JobRow = {
  id: string
  status: string
  available_at: Date | string
  completed_at: Date | string | null
  last_error: string | null
  payload: unknown
  created_at: Date | string
}

const LIVE_STATUSES = new Set(['pending', 'retrying', 'running'])

function emptyResult(): ContactSyncResult {
  return { employed: 0, hired: 0, restored: 0, departed: 0, skipped: 0, updated: 0, supplierPurchasersCleared: 0 }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function asCount(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
}

export function parseContactSyncResult(value: unknown): ContactSyncResult | null {
  if (!isObject(value)) return null
  return {
    employed: asCount(value.employed),
    hired: asCount(value.hired),
    restored: asCount(value.restored),
    departed: asCount(value.departed),
    skipped: asCount(value.skipped),
    updated: asCount(value.updated),
    supplierPurchasersCleared: asCount(value.supplierPurchasersCleared),
  }
}

function isoValue(value: Date | string | null | undefined) {
  if (!value) return null
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

function isUniqueViolation(error: unknown) {
  return Boolean(error && typeof error === 'object' && 'code' in error && (error as { code?: string }).code === '23505')
}

async function loadLocalUsers(pool: Queryable) {
  const result = await pool.query<LocalUserRow>(
    `SELECT id, feishu_union_id AS union_id, name, avatar_url, is_active
     FROM users
     WHERE feishu_union_id IS NOT NULL`,
  )
  return new Map(result.rows.map((row) => [row.union_id, row]))
}

function contactAvatarParam(person: ContactUser) {
  return person.avatarUrl ?? null
}

async function upsertLocalContactUser(pool: Queryable, person: ContactUser, isActive: boolean) {
  await pool.query(
    `INSERT INTO users (feishu_union_id, name, avatar_url, is_active)
     VALUES ($1, $2, $3::text, $4)
     ON CONFLICT (feishu_union_id) DO UPDATE
     SET name = EXCLUDED.name,
         avatar_url = COALESCE(EXCLUDED.avatar_url, users.avatar_url),
         is_active = EXCLUDED.is_active,
         updated_at = now()`,
    [person.unionId, person.name, contactAvatarParam(person), isActive],
  )
}

async function updateLocalProfile(pool: Queryable, person: ContactUser) {
  const result = await pool.query(
    `UPDATE users
     SET name = $2,
         avatar_url = COALESCE($3::text, avatar_url),
         updated_at = now()
     WHERE feishu_union_id = $1
       AND (name IS DISTINCT FROM $2 OR ($3::text IS NOT NULL AND avatar_url IS DISTINCT FROM $3::text))`,
    [person.unionId, person.name, contactAvatarParam(person)],
  )
  return (result.rowCount ?? 0) > 0
}

async function applyEmployment(pool: Pool, unionId: string, isActive: boolean) {
  try {
    await setPersonnelEmployment(pool, { unionId, isActive, actorUserId: null, source: 'contact_sync' })
    return 'applied' as const
  } catch (error) {
    if (error instanceof PersonnelRoleError && error.code === 'last_super_admin') return 'skipped' as const
    throw error
  }
}

async function confirmDeparture(config: AppConfig, unionId: string) {
  const lookup = await lookupContactUser(config, unionId)
  if (lookup.status === 'not_found') return 'depart' as const
  if (lookup.status === 'forbidden') return 'skip' as const
  return isContactUserEmployed(lookup.user) ? 'skip' as const : 'depart' as const
}

export async function applyContactDirectorySync(pool: Pool, config: AppConfig): Promise<ContactSyncResult> {
  const employed = await listEmployedContactUsers(config)
  if (employed.size === 0) throw new Error('contact_directory_empty')

  const locals = await loadLocalUsers(pool)
  const result = emptyResult()
  result.employed = employed.size

  for (const person of employed.values()) {
    const local = locals.get(person.unionId)
    if (!local) {
      await upsertLocalContactUser(pool, person, true)
      result.hired += 1
      continue
    }
    if (!local.is_active) {
      const applied = await applyEmployment(pool, person.unionId, true)
      if (applied === 'skipped') result.skipped += 1
      else result.restored += 1
    }
    if (await updateLocalProfile(pool, person)) result.updated += 1
  }

  for (const local of locals.values()) {
    if (employed.has(local.union_id)) continue
    if (!local.is_active) {
      const cleared = await clearDepartedSupplierPurchaser(pool, config, { unionId: local.union_id, name: local.name })
      result.supplierPurchasersCleared += cleared
      continue
    }
    const decision = await confirmDeparture(config, local.union_id)
    if (decision !== 'depart') {
      result.skipped += 1
      continue
    }
    const applied = await applyEmployment(pool, local.union_id, false)
    if (applied === 'skipped') result.skipped += 1
    else {
      result.departed += 1
      const cleared = await clearDepartedSupplierPurchaser(pool, config, { unionId: local.union_id, name: local.name })
      result.supplierPurchasersCleared += cleared
    }
  }

  return result
}

async function insertContactSyncJob(pool: Queryable, availableAt: Date, trigger: 'schedule' | 'manual') {
  try {
    const inserted = await pool.query<{ id: string; status: string; available_at: Date }>(
      `INSERT INTO jobs (job_type, payload, available_at)
       VALUES ($1, $2::jsonb, $3)
       ON CONFLICT ((1)) WHERE job_type = 'feishu.contact.sync' AND status IN ('pending', 'retrying') DO NOTHING
       RETURNING id, status, available_at`,
      [CONTACT_SYNC_JOB_TYPE, JSON.stringify({ trigger }), availableAt],
    )
    return inserted.rows[0] ?? null
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    return null
  }
}

async function loadQueuedContactSync(pool: Queryable) {
  const result = await pool.query<JobRow>(
    `SELECT id, status, available_at, completed_at, last_error, payload, created_at
     FROM jobs
     WHERE job_type = $1 AND status IN ('pending', 'retrying')
     ORDER BY available_at, created_at
     LIMIT 1`,
    [CONTACT_SYNC_JOB_TYPE],
  )
  return result.rows[0] ?? null
}

async function loadRunningContactSync(pool: Queryable) {
  const result = await pool.query<JobRow>(
    `SELECT id, status, available_at, completed_at, last_error, payload, created_at
     FROM jobs
     WHERE job_type = $1 AND status = 'running'
     ORDER BY created_at DESC
     LIMIT 1`,
    [CONTACT_SYNC_JOB_TYPE],
  )
  return result.rows[0] ?? null
}

export async function scheduleNextContactSync(pool: Queryable, from = new Date()) {
  const queued = await loadQueuedContactSync(pool)
  if (queued) return queued
  const inserted = await insertContactSyncJob(pool, new Date(from.getTime() + CONTACT_SYNC_INTERVAL_MS), 'schedule')
  return inserted ?? await loadQueuedContactSync(pool)
}

export async function persistContactSyncResult(pool: Queryable, jobId: string, result: ContactSyncResult) {
  await pool.query(
    `UPDATE jobs
     SET payload = COALESCE(payload, '{}'::jsonb) || $2::jsonb
     WHERE id = $1`,
    [jobId, JSON.stringify({ lastResult: result })],
  )
  await pool.query(
    `UPDATE jobs AS old
     SET status = 'archived', completed_at = COALESCE(old.completed_at, now()), leased_until = NULL, lease_owner = NULL
     WHERE old.job_type = $2 AND old.status = 'dead_letter' AND old.id <> $1
       AND old.created_at < (SELECT current.created_at FROM jobs current WHERE current.id = $1)
       AND old.last_error IN ('fetch failed', 'feishu_dns_unavailable')`,
    [jobId, CONTACT_SYNC_JOB_TYPE],
  )
}

export async function ensureContactSyncSchedule(pool: Queryable) {
  const queued = await loadQueuedContactSync(pool)
  if (queued) return queued
  const running = await loadRunningContactSync(pool)
  if (running) return running
  const lastCompleted = await pool.query<{ completed_at: Date | string | null }>(
    `SELECT completed_at
     FROM jobs
     WHERE job_type = $1 AND status = 'completed' AND completed_at IS NOT NULL
     ORDER BY completed_at DESC
     LIMIT 1`,
    [CONTACT_SYNC_JOB_TYPE],
  )
  const completedAt = lastCompleted.rows[0]?.completed_at
  const completedTime = completedAt ? new Date(completedAt).getTime() : NaN
  const dueAt = Number.isFinite(completedTime) ? new Date(completedTime + CONTACT_SYNC_INTERVAL_MS) : new Date()
  const availableAt = dueAt.getTime() > Date.now() ? dueAt : new Date()
  return insertContactSyncJob(pool, availableAt, 'schedule')
}

export async function enqueueContactSyncNow(pool: Queryable) {
  const running = await loadRunningContactSync(pool)
  if (running) return { job: running, alreadyRunning: true as const }

  const pulled = await pool.query<JobRow>(
    `UPDATE jobs
     SET available_at = now()
     WHERE job_type = $1 AND status IN ('pending', 'retrying')
     RETURNING id, status, available_at, completed_at, last_error, payload, created_at`,
    [CONTACT_SYNC_JOB_TYPE],
  )
  if (pulled.rows[0]) return { job: pulled.rows[0], alreadyRunning: false as const }

  const inserted = await insertContactSyncJob(pool, new Date(), 'manual')
  if (inserted) {
    return {
      job: { ...inserted, completed_at: null, last_error: null, payload: { trigger: 'manual' }, created_at: new Date() },
      alreadyRunning: false as const,
    }
  }
  const queued = await loadQueuedContactSync(pool)
  const current = queued ?? await loadRunningContactSync(pool)
  if (!current) throw new Error('contact_sync_enqueue_failed')
  return { job: current, alreadyRunning: current.status === 'running' }
}

export async function loadContactSyncStatus(pool: Queryable): Promise<ContactSyncStatus> {
  const result = await pool.query<JobRow>(
    `SELECT id, status, available_at, completed_at, last_error, payload, created_at
     FROM jobs
     WHERE job_type = $1
     ORDER BY created_at DESC
     LIMIT 30`,
    [CONTACT_SYNC_JOB_TYPE],
  )
  const jobs = result.rows
  const live = jobs.find((job) => LIVE_STATUSES.has(job.status))
  const finished = jobs.find((job) => job.status === 'completed' || job.status === 'dead_letter')
  const lastResult = finished?.status === 'completed' && isObject(finished.payload)
    ? parseContactSyncResult(finished.payload.lastResult)
    : null
  return {
    status: live?.status ?? finished?.status ?? 'idle',
    running: live?.status === 'running' || live?.status === 'retrying',
    nextRunAt: live ? isoValue(live.available_at) : null,
    lastRunAt: isoValue(finished?.completed_at) ?? isoValue(finished?.created_at),
    lastError: finished?.status === 'dead_letter' ? (finished.last_error ?? 'contact_sync_failed') : null,
    lastResult,
  }
}

function publicJob(job: { id: string; status: string; available_at: Date | string }) {
  return { id: job.id, status: job.status, availableAt: isoValue(job.available_at) }
}

export async function registerContactSyncRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get('/api/admin/contact-sync', async (request, reply) => {
    const access = await requireSuperAdmin(request, config, pool)
    if (access.status !== 200) return sendAdminAccessError(request, reply, access.status)
    try {
      return await loadContactSyncStatus(pool!)
    } catch (error) {
      request.log.error({ err: error }, 'Admin contact sync status failed')
      return reply.code(503).send({ error: 'contact_sync_unavailable', requestId: request.id })
    }
  })

  app.post('/api/admin/contact-sync', async (request, reply) => {
    const access = await requireSuperAdmin(request, config, pool)
    if (access.status !== 200) return sendAdminAccessError(request, reply, access.status)
    try {
      const queued = await enqueueContactSyncNow(pool!)
      return reply.code(queued.alreadyRunning ? 202 : 200).send({
        alreadyRunning: queued.alreadyRunning,
        job: publicJob(queued.job),
      })
    } catch (error) {
      request.log.error({ err: error }, 'Admin contact sync enqueue failed')
      return reply.code(503).send({ error: 'contact_sync_unavailable', requestId: request.id })
    }
  })
}
