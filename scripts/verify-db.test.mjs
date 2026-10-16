import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

test('database verification reports pending sync recovery gaps and supports strict mode', async () => {
  const source = await readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), 'verify-db.ts'), 'utf8')
  assert.match(source, /orphaned_pending_quotes/)
  assert.match(source, /o\.aggregate_type = 'quote' AND o\.aggregate_id = q\.id/)
  assert.match(source, /j\.payload->>'quoteId' = q\.id::text/)
  assert.match(source, /VERIFY_DB_STRICT_SYNC === '1'/)
  assert.match(source, /AIBJ_SYNC_HEALTH_BASELINE/)
  assert.match(source, /deploy\/sync-health-baseline\.json/)
  assert.match(source, /orphanedPending > orphanedLimit/)
  assert.match(source, /q\.updated_at < now\(\) - interval '60 seconds'/)
  assert.match(source, /deadLetterJobs > deadLetterLimit/)
  assert.match(source, /sync_health_baseline_path/)
  assert.match(source, /baseline_orphaned_pending_quotes/)
  assert.match(source, /dead_letter_jobs_last_24h/)
  assert.match(source, /dead_letter_jobs_last_7d/)
  assert.match(source, /oldest_dead_lettered_at/)
  assert.match(source, /newest_dead_lettered_at/)
  assert.match(source, /unknownMigrationNames/)
  assert.match(source, /LEGACY_MIGRATION_ALIASES/)
  assert.match(source, /legacyMigrationNames/)
  assert.match(source, /legacy_migrations: legacyMigrationNames\.length/)
  assert.match(source, /missingMigrationNames/)
  assert.match(source, /missing_migrations: missingMigrationNames\.length/)
  assert.match(source, /missingMigrations > 0/)
  assert.match(source, /filter\(\(name\) => name\.endsWith\('\.sql'\)\)\.sort\(\)/)
  assert.match(source, /const missingMigrationNames = migrationNames\.filter/)
  assert.match(source, /migration_files: migrationFiles\.size/)
  assert.match(source, /VERIFY_DB_REPORT_PATH/)
  assert.match(source, /generated_at: new Date\(\)\.toISOString\(\)/)
  assert.match(source, /VERIFY_DB_COMMIT_SHA/)
  assert.match(source, /const reportFile = path\.resolve\(reportPath\)/)
  assert.match(source, /writeFile\(reportFile/)
  assert.match(source, /LIMIT 50/)
})

test('dead-letter review has a partial index aligned with paginated ordering', async () => {
  const migration = await readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'db', 'migrations', '031_dead_letter_review_idx.sql'), 'utf8')
  assert.match(migration, /CREATE INDEX jobs_dead_letter_review_idx/)
  assert.match(migration, /dead_lettered_at DESC NULLS LAST, created_at DESC, id DESC/)
  assert.match(migration, /WHERE status = 'dead_letter'/)
})
