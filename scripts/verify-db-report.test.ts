import assert from 'node:assert/strict'
import test from 'node:test'
import { databaseConsoleReport } from './verify-db-report.js'

test('compact database output preserves health failures and leaves full audit rows unchanged', () => {
  const report = {
    quote_rows: [{ id: 'first', status: 'approved' }, { id: 'second', status: 'draft' }],
    quotes: 2, dead_letter_jobs: 3, missing_migrations: 1, pending_compatible_migrations: false,
    orphaned_pending_quote_rows: [{ id: 'orphan' }],
  }
  const full = JSON.stringify(report)
  assert.deepEqual(databaseConsoleReport(report, true), {
    quotes: 2, dead_letter_jobs: 3, missing_migrations: 1, pending_compatible_migrations: false,
    orphaned_pending_quote_rows: [{ id: 'orphan' }], quote_rows_count: 2,
  })
  assert.equal(JSON.stringify(report), full)
  assert.equal(databaseConsoleReport(report, false), report)
})

test('compact database output keeps an empty audit count numeric', () => {
  assert.deepEqual(databaseConsoleReport({ quote_rows: [], quotes: 0 }, true), { quotes: 0, quote_rows_count: 0 })
})
