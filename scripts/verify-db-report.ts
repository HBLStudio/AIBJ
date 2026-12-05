type DatabaseReport = { quote_rows: unknown[] } & Record<string, unknown>

export function databaseConsoleReport(report: DatabaseReport, summary: boolean) {
  if (!summary) return report
  const health = { ...report }
  for (const key of [
    'quote_rows',
    'orphaned_pending_quote_rows',
    'legacy_migration_names',
    'unknown_migration_names',
    'missing_migration_names',
  ]) delete health[key]
  return { ...health, quote_rows_count: report.quote_rows.length }
}
