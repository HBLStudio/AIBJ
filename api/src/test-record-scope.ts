import { canViewTestRecords, isTestRecord, TEST_RECORD_OWNER_FIELD, TEST_RECORD_OWNER_UNION_ID } from '../../shared/test-records.js'

export { canViewTestRecords }
export type TestRecordScope = 'regular' | 'test'

export function testRecordScopeError(value: unknown, unionId: string) {
  if (value === undefined || value === '' || value === 'regular') return null
  if (value !== 'test') return { statusCode: 400, error: 'invalid_test_record_scope' } as const
  return canViewTestRecords(unionId) ? null : { statusCode: 403, error: 'test_record_scope_forbidden' } as const
}

export function testRecordSql(alias: string) {
  if (!/^[a-z_][a-z0-9_]*$/i.test(alias)) throw new Error('invalid_record_alias')
  return `COALESCE(${alias}.payload->>'${TEST_RECORD_OWNER_FIELD}' = '${TEST_RECORD_OWNER_UNION_ID}', false)`
}

/** Lists always select one range. The real owner can read a test detail directly. */
export function testRecordListSql(alias: string, scope: unknown = '') {
  const predicate = testRecordSql(alias)
  return scope === 'test' ? predicate : `NOT (${predicate})`
}

export function testRecordAccessibleSql(alias: string, unionId: string) {
  return canViewTestRecords(unionId) ? 'TRUE' : testRecordListSql(alias)
}

export function canAccessTestRecord(row: unknown, unionId: string) {
  return canViewTestRecords(unionId) || !isTestRecord(row)
}
