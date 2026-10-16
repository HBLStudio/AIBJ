import '../shared/load-env.js'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { Client } from 'pg'
import { loadConfig } from '../shared/config.js'

const config = loadConfig()

if (!config.DATABASE_URL) {
  throw new Error('DATABASE_URL is required to run migrations.')
}

const migrationLockTimeoutMs = Number(process.env.AIBJ_MIGRATION_LOCK_TIMEOUT_MS ?? '5000')
if (!Number.isInteger(migrationLockTimeoutMs) || migrationLockTimeoutMs < 1000 || migrationLockTimeoutMs > 60000) {
  throw new Error('AIBJ_MIGRATION_LOCK_TIMEOUT_MS must be an integer between 1000 and 60000.')
}
const migrationStatementTimeoutMs = Number(process.env.AIBJ_MIGRATION_STATEMENT_TIMEOUT_MS ?? '120000')
if (!Number.isInteger(migrationStatementTimeoutMs) || migrationStatementTimeoutMs < 1000 || migrationStatementTimeoutMs > 600000) {
  throw new Error('AIBJ_MIGRATION_STATEMENT_TIMEOUT_MS must be an integer between 1000 and 600000.')
}

const migrationDirectory = path.resolve('db/migrations')
const client = new Client({ connectionString: config.DATABASE_URL })
const migrationAdvisoryLockName = 'aibj.schema_migrations'
const migrationSchema = process.env.AIBJ_MIGRATION_SCHEMA?.trim() ?? ''

if (migrationSchema && !/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(migrationSchema)) {
  throw new Error('AIBJ_MIGRATION_SCHEMA must be a valid PostgreSQL identifier.')
}
if (migrationSchema && process.env.NODE_ENV === 'production') {
  throw new Error('AIBJ_MIGRATION_SCHEMA is only allowed outside production.')
}

function quoteIdentifier(identifier: string) {
  return `"${identifier.replaceAll('"', '""')}"`
}

async function assertMigrationLedgerConsistency(applied: Set<string>) {
  if (applied.size !== 0) return
  const existing = await client.query<{ table_name: string }>(
    `SELECT table_name
       FROM information_schema.tables
      WHERE table_schema = current_schema()
        AND table_name = ANY($1::text[])
      ORDER BY table_name`,
    [['users', 'quotes', 'jobs', 'auth_sessions']],
  )
  if (existing.rows.length > 0) {
    throw new Error(`Migration ledger is empty but business tables already exist: ${existing.rows.map((row) => row.table_name).join(', ')}.`)
  }
}

function requiresExclusiveMigrationWindow(sql: string) {
  return /\bDROP\s+(?:COLUMN|TABLE|INDEX)\b/i.test(sql)
    || /\bRENAME\s+COLUMN\b/i.test(sql)
    || /\bALTER\s+TABLE[\s\S]{0,240}?\bALTER\s+COLUMN[\s\S]{0,120}?\bTYPE\b/i.test(sql)
    || /\bALTER\s+TABLE[\s\S]{0,240}?\bALTER\s+COLUMN[\s\S]{0,120}?\bSET\s+NOT\s+NULL\b/i.test(sql)
    || /\bCREATE\s+(?:UNIQUE\s+)?INDEX(?!\s+CONCURRENTLY)\b/i.test(sql)
}

async function acquireMigrationAdvisoryLock() {
  const deadline = Date.now() + migrationLockTimeoutMs
  while (true) {
    const result = await client.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_lock(hashtextextended('aibj.schema_migrations', 0)) AS locked",
    )
    if (result.rows[0]?.locked === true) return true
    if (Date.now() >= deadline) {
      throw new Error(`Could not acquire migration advisory lock within ${migrationLockTimeoutMs}ms.`)
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

await client.connect()

let migrationLockAcquired = false
try {
  if (migrationSchema) {
    const quotedSchema = quoteIdentifier(migrationSchema)
    await client.query(`CREATE SCHEMA IF NOT EXISTS ${quotedSchema}`)
    await client.query(`SET search_path TO ${quotedSchema}, public`)
  }
  await client.query("SELECT set_config('lock_timeout', $1, false)", [`${migrationLockTimeoutMs}ms`])
  await client.query("SELECT set_config('statement_timeout', $1, false)", [`${migrationStatementTimeoutMs}ms`])
  migrationLockAcquired = await acquireMigrationAdvisoryLock()
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `)

  const applied = new Set(
    (await client.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map((row) => row.name),
  )
  await assertMigrationLedgerConsistency(applied)
  const isFreshDatabase = applied.size === 0
  const migrationNames = (await readdir(migrationDirectory))
    .filter((name) => name.endsWith('.sql'))
    .sort()

  for (const name of migrationNames) {
    if (applied.has(name)) continue

    const sql = await readFile(path.join(migrationDirectory, name), 'utf8')
    if (!isFreshDatabase && requiresExclusiveMigrationWindow(sql) && process.env.AIBJ_ALLOW_DESTRUCTIVE_MIGRATIONS !== '1') {
      throw new Error(`Migration ${name} contains destructive DDL and requires an exclusive maintenance window; set AIBJ_ALLOW_DESTRUCTIVE_MIGRATIONS=1 when running it separately.`)
    }
    await client.query('BEGIN')
    try {
      await client.query(sql)
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name])
      await client.query('COMMIT')
      console.info(`Applied ${name}`)
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    }
  }
} finally {
  if (migrationLockAcquired) {
    await client.query("SELECT pg_advisory_unlock(hashtextextended('aibj.schema_migrations', 0))").catch((error) => {
      console.error(`Failed to release migration advisory lock ${migrationAdvisoryLockName}.`, error)
    })
  }
  await client.end()
}
