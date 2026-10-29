import '../shared/load-env.js'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { Client } from 'pg'
import { databaseConsoleReport } from './verify-db-report.js'

type SyncHealthBaseline = {
  orphaned_pending_quotes: number
  dead_letter_jobs: number
}

async function loadSyncHealthBaseline(): Promise<{ path: string; values: SyncHealthBaseline } | null> {
  const configured = process.env.AIBJ_SYNC_HEALTH_BASELINE?.trim()
  const baselinePath = configured || path.resolve('deploy/sync-health-baseline.json')
  let raw: string
  try {
    raw = await readFile(baselinePath, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      if (configured) throw new Error(`sync_health_baseline_missing:${baselinePath}`)
      return null
    }
    throw error
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error(`sync_health_baseline_invalid:${baselinePath}`)
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error(`sync_health_baseline_invalid:${baselinePath}`)
  }
  const orphaned = Number((parsed as { orphaned_pending_quotes?: unknown }).orphaned_pending_quotes)
  const deadLetters = Number((parsed as { dead_letter_jobs?: unknown }).dead_letter_jobs)
  if (!Number.isInteger(orphaned) || orphaned < 0 || !Number.isInteger(deadLetters) || deadLetters < 0) {
    throw new Error(`sync_health_baseline_invalid:${baselinePath}`)
  }
  return { path: baselinePath, values: { orphaned_pending_quotes: orphaned, dead_letter_jobs: deadLetters } }
}

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.')

const client = new Client({ connectionString: process.env.DATABASE_URL })

const LEGACY_MIGRATION_ALIASES: Record<string, string> = {
  '007_auth_sessions.sql': '008_auth_sessions.sql',
}

function requiresExclusiveMigrationWindow(sql: string) {
  return /\bDROP\s+(?:COLUMN|TABLE|INDEX)\b/i.test(sql)
    || /\bRENAME\s+COLUMN\b/i.test(sql)
    || /\bALTER\s+TABLE[\s\S]{0,240}?\bALTER\s+COLUMN[\s\S]{0,120}?\bTYPE\b/i.test(sql)
    || /\bALTER\s+TABLE[\s\S]{0,240}?\bALTER\s+COLUMN[\s\S]{0,120}?\bSET\s+NOT\s+NULL\b/i.test(sql)
    || /\bCREATE\s+(?:UNIQUE\s+)?INDEX(?!\s+CONCURRENTLY)\b/i.test(sql)
}

async function pendingMigrationsAreCompatible(names: string[]) {
  if (names.length === 0) return true
  if (process.env.VERIFY_DB_ALLOW_PENDING_COMPATIBLE_MIGRATIONS !== '1') return false
  for (const name of names) {
    const sql = await readFile(path.join(path.resolve('db/migrations'), name), 'utf8')
    if (requiresExclusiveMigrationWindow(sql)) return false
  }
  return true
}

await client.connect()
try {
  const migrationNames = (await readdir(path.resolve('db/migrations'))).filter((name) => name.endsWith('.sql')).sort()
  const migrationFiles = new Set(migrationNames)
  const result = await client.query<{
    current_user: string
    current_database: string
    migrations: number
    quotes: number
    synced_quotes: number
    completed_outbox: number
    quote_links: number
    pending_outbox: number
    pending_quotes: number
    orphaned_pending_quotes: number
    dead_letter_jobs: number
    dead_letter_jobs_last_24h: number
    dead_letter_jobs_last_7d: number
    oldest_dead_lettered_at: Date | null
    newest_dead_lettered_at: Date | null
    orphaned_pending_quote_rows: Array<{ id: string; sync_status: string; status: string; updated_at: string }>
    quote_rows: Array<{ id: string; status: string; base_status: unknown }>
  }>(`
    SELECT current_user, current_database(),
      (SELECT count(*)::int FROM schema_migrations) AS migrations,
      (SELECT count(*)::int FROM quotes) AS quotes,
      (SELECT count(*)::int FROM quotes WHERE sync_status = 'synced') AS synced_quotes,
      (SELECT count(*)::int FROM outbox_messages WHERE status = 'completed') AS completed_outbox,
      (SELECT count(*)::int FROM feishu_record_links WHERE entity_type = 'quote') AS quote_links,
      (SELECT count(*)::int FROM outbox_messages WHERE status = 'pending') AS pending_outbox,
      (SELECT count(*)::int FROM quotes WHERE deleted_at IS NULL AND sync_status IN ('pending', 'running')) AS pending_quotes,
      (SELECT count(*)::int
       FROM quotes q
       WHERE q.deleted_at IS NULL
         AND q.sync_status IN ('pending', 'running')
         AND q.updated_at < now() - interval '60 seconds'
         AND NOT EXISTS (
           SELECT 1 FROM outbox_messages o
           WHERE o.aggregate_type = 'quote' AND o.aggregate_id = q.id
             AND o.status IN ('pending', 'retrying', 'running')
         )
         AND NOT EXISTS (
           SELECT 1 FROM jobs j
           WHERE j.payload->>'quoteId' = q.id::text
             AND j.status IN ('pending', 'retrying', 'running')
         )) AS orphaned_pending_quotes,
      (SELECT count(*)::int FROM jobs WHERE status = 'dead_letter') AS dead_letter_jobs,
      (SELECT count(*)::int
       FROM jobs
       WHERE status = 'dead_letter'
         AND dead_lettered_at >= now() - interval '24 hours') AS dead_letter_jobs_last_24h,
      (SELECT count(*)::int
       FROM jobs
       WHERE status = 'dead_letter'
         AND dead_lettered_at >= now() - interval '7 days') AS dead_letter_jobs_last_7d,
      (SELECT min(dead_lettered_at) FROM jobs WHERE status = 'dead_letter') AS oldest_dead_lettered_at,
      (SELECT max(dead_lettered_at) FROM jobs WHERE status = 'dead_letter') AS newest_dead_lettered_at,
      (SELECT COALESCE(json_agg(json_build_object(
        'id', q.id,
        'sync_status', q.sync_status,
        'status', q.status,
        'updated_at', q.updated_at
      ) ORDER BY q.updated_at DESC), '[]'::json)
       FROM (
         SELECT q.id, q.sync_status, q.status, q.updated_at
         FROM quotes q
         WHERE q.deleted_at IS NULL
           AND q.sync_status IN ('pending', 'running')
           AND q.updated_at < now() - interval '60 seconds'
           AND NOT EXISTS (
             SELECT 1 FROM outbox_messages o
             WHERE o.aggregate_type = 'quote' AND o.aggregate_id = q.id
               AND o.status IN ('pending', 'retrying', 'running')
           )
           AND NOT EXISTS (
             SELECT 1 FROM jobs j
             WHERE j.payload->>'quoteId' = q.id::text
               AND j.status IN ('pending', 'retrying', 'running')
           )
         ORDER BY q.updated_at DESC
         LIMIT 50
       ) q) AS orphaned_pending_quote_rows,
      (SELECT COALESCE(json_agg(json_build_object(
        'id', id,
        'status', status,
        'base_status', payload->'fields'->'业务状态'
      ) ORDER BY id), '[]'::json) FROM quotes) AS quote_rows
  `)
  const appliedMigrations = await client.query<{ name: string }>('SELECT name FROM schema_migrations ORDER BY name')
  const appliedMigrationNames = new Set(appliedMigrations.rows.map((row) => row.name))
  const legacyMigrationNames = appliedMigrations.rows
    .map((row) => row.name)
    .filter((name) => !migrationFiles.has(name) && LEGACY_MIGRATION_ALIASES[name] && appliedMigrationNames.has(LEGACY_MIGRATION_ALIASES[name]!))
    .slice(0, 50)
  const unknownMigrationNames = appliedMigrations.rows
    .map((row) => row.name)
    .filter((name) => !migrationFiles.has(name) && !legacyMigrationNames.includes(name))
    .slice(0, 50)
  const missingMigrationNames = migrationNames.filter((name) => !appliedMigrationNames.has(name)).slice(0, 50)
  const pendingCompatibleMigrations = await pendingMigrationsAreCompatible(missingMigrationNames)
  const summary = result.rows[0]!
  const orphanedPending = Number(summary.orphaned_pending_quotes)
  const deadLetterJobs = Number(summary.dead_letter_jobs)
  const unknownMigrations = unknownMigrationNames.length
  const missingMigrations = missingMigrationNames.length
  const baseline = await loadSyncHealthBaseline()
  const orphanedLimit = baseline?.values.orphaned_pending_quotes ?? 0
  const deadLetterLimit = baseline?.values.dead_letter_jobs ?? 0
  const report = {
    ...summary,
    generated_at: new Date().toISOString(),
    commit_sha: process.env.VERIFY_DB_COMMIT_SHA?.trim() || null,
    migration_files: migrationFiles.size,
    legacy_migrations: legacyMigrationNames.length,
    legacy_migration_names: legacyMigrationNames,
    unknown_migrations: unknownMigrationNames.length,
    unknown_migration_names: unknownMigrationNames,
    missing_migrations: missingMigrationNames.length,
    missing_migration_names: missingMigrationNames,
    pending_compatible_migrations: pendingCompatibleMigrations,
    sync_health_baseline_path: baseline?.path ?? null,
    sync_health_baseline_orphaned_pending_quotes: baseline ? orphanedLimit : null,
    sync_health_baseline_dead_letter_jobs: baseline ? deadLetterLimit : null,
  }
  const reportPath = process.env.VERIFY_DB_REPORT_PATH?.trim()
  if (reportPath) {
    const reportFile = path.resolve(reportPath)
    await mkdir(path.dirname(reportFile), { recursive: true })
    await writeFile(reportFile, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  }
  const serializedReport = JSON.stringify(databaseConsoleReport(report, process.env.VERIFY_DB_SUMMARY === '1'))
  console.info(serializedReport)
  if (
    process.env.VERIFY_DB_STRICT_SYNC === '1'
    && (orphanedPending > orphanedLimit || deadLetterJobs > deadLetterLimit || unknownMigrations > 0 || (missingMigrations > 0 && !pendingCompatibleMigrations))
  ) {
    throw new Error(`sync_health_failed:orphaned_pending_quotes=${orphanedPending};dead_letter_jobs=${deadLetterJobs};unknown_migrations=${unknownMigrations};missing_migrations=${missingMigrations};baseline_orphaned_pending_quotes=${orphanedLimit};baseline_dead_letter_jobs=${deadLetterLimit}`)
  }
} finally {
  await client.end()
}
