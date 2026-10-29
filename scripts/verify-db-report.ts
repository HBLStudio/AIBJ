type DatabaseReport = { quote_rows: unknown[] } & Record<string, unknown>

export function databaseConsoleReport(report: DatabaseReport, summary: boolean) {
  if (!summary) return report
  const { quote_rows: quoteRows, ...health } = report
  return { ...health, quote_rows_count: quoteRows.length }
}
