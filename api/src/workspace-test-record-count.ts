import type { Pool } from 'pg'
import { canViewTestRecords, testRecordListSql } from './test-record-scope.js'

// Call with the search/column-filter conditions before category and status.
export async function loadWorkspaceTestTotal(pool: Pool, input: {
  alias: string
  unionId: string
  scope: unknown
  allowPurchaser?: boolean
  conditions: string[]
  values: Array<string | number | string[]>
  fromSql: string | ((where: string) => string)
}) {
  if (!canViewTestRecords(input.unionId) && !input.allowPurchaser) return undefined
  const selectedScope = testRecordListSql(input.alias, input.scope)
  const conditions = input.conditions.map(condition =>
    condition === selectedScope ? testRecordListSql(input.alias, 'test') : condition)
  const where = conditions.join(' AND ')
  const from = typeof input.fromSql === 'function' ? input.fromSql(where) : input.fromSql
  const result = await pool.query<{ test_total: string | number }>(
    `SELECT COUNT(*)::text AS test_total FROM ${from} WHERE ${where}`,
    input.values,
  )
  return Number(result.rows[0]?.test_total ?? 0)
}
