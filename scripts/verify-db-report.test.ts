import assert from 'node:assert/strict'
import test from 'node:test'
import { databaseConsoleReport } from './verify-db-report.js'

test('compact database output preserves health counts without printing quote identifiers', () => {
  const report = {
    quote_rows: [{ id: 'first', status: 'approved' }, { id: 'second', status: 'draft' }],
    quotes: 2, dead_letter_jobs: 3, missing_migrations: 1, pending_compatible_migrations: false,
    orphaned_pending_quotes: 1,
    orphaned_pending_quote_rows: [{ id: 'orphan', sync_status: 'running', status: 'draft', updated_at: '2026-11-26T00:00:00.000Z' }],
    legacy_migration_names: ['legacy-internal-name'],
    unknown_migration_names: ['unknown-internal-name'],
    missing_migration_names: ['missing-internal-name'],
  }
  const full = JSON.stringify(report)
  assert.deepEqual(databaseConsoleReport(report, true), {
    quotes: 2, dead_letter_jobs: 3, missing_migrations: 1, pending_compatible_migrations: false,
    orphaned_pending_quotes: 1, quote_rows_count: 2,
  })
  assert.doesNotMatch(JSON.stringify(databaseConsoleReport(report, true)), /"first"|"second"|"id"|internal-name/)
  assert.equal(JSON.stringify(report), full)
  assert.equal(databaseConsoleReport(report, false), report)
})

test('compact database output keeps an empty audit count numeric', () => {
  assert.deepEqual(databaseConsoleReport({
    quote_rows: [], orphaned_pending_quote_rows: [], orphaned_pending_quotes: 0, quotes: 0,
  }, true), { quotes: 0, orphaned_pending_quotes: 0, quote_rows_count: 0 })
})
