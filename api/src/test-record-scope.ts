import { canViewTestRecords, isTestRecord, TEST_RECORD_OWNER_FIELD, TEST_RECORD_OWNER_UNION_ID } from '../../shared/test-records.js'

export const PURCHASER_TRAINING_BATCH = 'srm-formal-test-20261223-v2'

export { canViewTestRecords }
export type TestRecordScope = 'regular' | 'test'

export function testRecordScopeError(value: unknown, unionId: string, options: { allowPurchaser?: boolean } = {}) {
  if (value === undefined || value === '' || value === 'regular') return null
  if (value !== 'test') return { statusCode: 400, error: 'invalid_test_record_scope' } as const
  // Purchasers can open their own testing range in the contract workspace.
  // Their record queries remain filtered by the purchaser's verified union ID.
  return unionId.trim() && (canViewTestRecords(unionId) || options.allowPurchaser)
    ? null
    : { statusCode: 403, error: 'test_record_scope_forbidden' } as const
}

export function testRecordSql(alias: string) {
  if (!/^[a-z_][a-z0-9_]*$/i.test(alias)) throw new Error('invalid_record_alias')
  return `COALESCE(${alias}.payload->>'${TEST_RECORD_OWNER_FIELD}' = '${TEST_RECORD_OWNER_UNION_ID}', false)`
}

/** Lists always select one range. The real owner can read a test detail directly. */
export function testRecordListSql(alias: string, scope: unknown = '', unionId?: string): string {
  const predicate = testRecordSql(alias)
  if (scope === 'test' && unionId !== undefined && !canViewTestRecords(unionId)) return 'FALSE'
  return scope === 'test' ? predicate : `NOT (${predicate})`
}

export function testRecordScopedListSql(alias: string, scope: unknown, unionId: string) {
  return testRecordListSql(alias, scope, unionId)
}

export function testRecordAccessibleSql(alias: string, unionId: string) {
  return canViewTestRecords(unionId) ? 'TRUE' : testRecordListSql(alias)
}

export function canAccessTestRecord(row: unknown, unionId: string) {
  return canViewTestRecords(unionId) || !isTestRecord(row)
}

export function purchaserTrainingBatchSql(alias: string) {
  return `(${testRecordSql(alias)} AND ${alias}.payload->>'srmPurchaserTrainingBatch' = '${PURCHASER_TRAINING_BATCH}')`
}
