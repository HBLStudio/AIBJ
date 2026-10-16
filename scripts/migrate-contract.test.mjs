import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'

const root = path.resolve(import.meta.dirname, '..')

test('migrations fail fast on database lock contention', async () => {
  const source = await readFile(path.join(root, 'scripts/migrate.ts'), 'utf8')
  assert.match(source, /AIBJ_MIGRATION_LOCK_TIMEOUT_MS \?\? '5000'/)
  assert.match(source, /const migrationLockTimeoutMs = Number\(/)
  assert.match(source, /AIBJ_MIGRATION_STATEMENT_TIMEOUT_MS \?\? '120000'/)
  assert.match(source, /const migrationStatementTimeoutMs = Number\(/)
  assert.match(source, /between 1000 and 600000/)
  assert.doesNotMatch(source, /Number\.parseInt\(process\.env\.AIBJ_MIGRATION_LOCK_TIMEOUT_MS/)
  assert.match(source, /between 1000 and 60000/)
  assert.match(source, /set_config\('lock_timeout', \$1, false\)/)
  assert.match(source, /migrationLockTimeoutMs\}ms/)
  assert.match(source, /set_config\('statement_timeout', \$1, false\)/)
  assert.match(source, /migrationStatementTimeoutMs\}ms/)
  assert.match(source, /pg_try_advisory_lock\(hashtextextended\('aibj\.schema_migrations', 0\)\)/)
  assert.match(source, /Could not acquire migration advisory lock within/)
  assert.match(source, /pg_advisory_unlock\(hashtextextended\('aibj\.schema_migrations', 0\)\)/)
  assert.match(source, /migrationLockAcquired = await acquireMigrationAdvisoryLock\(\)/)
  assert.ok(source.indexOf("set_config('lock_timeout'") < source.indexOf('CREATE TABLE IF NOT EXISTS schema_migrations'))
  assert.ok(source.indexOf("set_config('statement_timeout'") < source.indexOf('CREATE TABLE IF NOT EXISTS schema_migrations'))
  assert.ok(source.indexOf('acquireMigrationAdvisoryLock()') < source.indexOf('SELECT name FROM schema_migrations'))
})

test('migration concurrency probe runs the real migrator only in an isolated schema', async () => {
  const source = await readFile(path.join(root, 'scripts', 'verify-migration-concurrency.ts'), 'utf8')
  const migrationSource = await readFile(path.join(root, 'scripts', 'migrate.ts'), 'utf8')
  assert.match(source, /AIBJ_ALLOW_MIGRATION_CONCURRENCY_PROBE=1/)
  assert.match(source, /AIBJ_MIGRATION_SCHEMA: schema/)
  assert.match(source, /Could not acquire migration advisory lock within 1000ms\./)
  assert.match(source, /DROP SCHEMA IF EXISTS/)
  assert.match(migrationSource, /AIBJ_MIGRATION_SCHEMA/)
  assert.match(migrationSource, /SET search_path TO/)
  assert.match(migrationSource, /only allowed outside production/)
})

test('existing databases reject destructive migrations during a blue-green publish', async () => {
  const source = await readFile(path.join(root, 'scripts/migrate.ts'), 'utf8')
  const publish = await readFile(path.join(root, 'scripts/windows/Publish-AIBJ.ps1'), 'utf8')
  assert.match(source, /requiresExclusiveMigrationWindow/)
  assert.match(source, /const isFreshDatabase = applied\.size === 0/)
  assert.match(source, /assertMigrationLedgerConsistency\(applied\)/)
  assert.match(source, /Migration ledger is empty but business tables already exist/)
  assert.match(source, /information_schema\.tables/)
  assert.match(source, /!isFreshDatabase && requiresExclusiveMigrationWindow/)
  assert.match(source, /AIBJ_ALLOW_DESTRUCTIVE_MIGRATIONS !== '1'/)
  assert.match(source, /DROP\\s\+\(\?:COLUMN\|TABLE\|INDEX\)/)
  assert.match(source, /CREATE\\s\+\(\?:UNIQUE\\s\+\)\?INDEX\(\?!\\s\+CONCURRENTLY\)/)
  assert.match(source, /RENAME\\s\+COLUMN/)
  assert.match(source, /requires an exclusive maintenance window/)
  assert.match(publish, /function Invoke-BackwardCompatibleMigrations/)
  assert.match(publish, /SetEnvironmentVariable\('AIBJ_ALLOW_DESTRUCTIVE_MIGRATIONS', '0', 'Process'\)/)
  assert.match(publish, /Invoke-BackwardCompatibleMigrations/)
})

test('disk retention migration does not require a maintenance window', async () => {
  const sql = await readFile(path.join(root, 'db/migrations/069_disk_retention.sql'), 'utf8')
  assert.doesNotMatch(sql, /CREATE\s+(?:UNIQUE\s+)?INDEX(?!\s+CONCURRENTLY)/i)
  assert.doesNotMatch(sql, /DROP\s+(?:COLUMN|TABLE|INDEX)/i)
  assert.doesNotMatch(sql, /RENAME\s+COLUMN/i)
  assert.match(sql, /ops\.disk\.retention/)
})
