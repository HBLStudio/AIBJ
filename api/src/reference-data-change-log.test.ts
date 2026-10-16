import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import {
  listReferenceChangeLogs,
  parseReferenceChangeLogCursor,
  parseReferenceChangeLogPageSize,
  parseReferenceChangeLogRecordId,
  publicReferenceChangeLog,
  REFERENCE_CHANGE_LOG_PAGE_SIZE,
} from './reference-data-change-log.js'
import { ReferenceDataError } from './reference-data-error.js'

function mockPool(queryImpl: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }>) {
  return { query: queryImpl }
}

test('parses change log query params', () => {
  assert.equal(parseReferenceChangeLogPageSize(undefined), REFERENCE_CHANGE_LOG_PAGE_SIZE)
  assert.equal(parseReferenceChangeLogPageSize('3'), 3)
  assert.equal(parseReferenceChangeLogPageSize('999'), 100)
  assert.equal(parseReferenceChangeLogPageSize('nope'), REFERENCE_CHANGE_LOG_PAGE_SIZE)
  assert.deepEqual(parseReferenceChangeLogRecordId(undefined), { recordId: null })
  assert.deepEqual(parseReferenceChangeLogRecordId('11111111-1111-4111-8111-111111111111'), {
    recordId: '11111111-1111-4111-8111-111111111111',
  })
  assert.deepEqual(parseReferenceChangeLogRecordId('not-a-uuid'), { error: 'reference_record_not_found' })
  assert.deepEqual(parseReferenceChangeLogCursor(), { cursor: null })
  assert.equal(parseReferenceChangeLogCursor('2026-09-24T07:00:00.123456Z')?.error, 'invalid_change_log_cursor')
  assert.equal(parseReferenceChangeLogCursor(undefined, '11111111-1111-4111-8111-111111111111')?.error, 'invalid_change_log_cursor')
})

test('public change log maps field diffs and hides raw payloads', () => {
  const mapped = publicReferenceChangeLog({
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    action: 'reference.update',
    acting_as_role: 'quoter',
    before_value: { fields: { 单价: '0.07', 汇总: '1' } },
    after_value: { fields: { 单价: '0.09', 汇总: '2' } },
    created_at: new Date('2026-09-24T07:12:03.627750Z'),
    created_at_cursor: '2026-09-24T07:12:03.627750Z',
    actor_name: '黄彬琳',
    actor_union_id: 'on_admin',
    business_id: 'PJ-14K-1188',
    record_id: '11111111-1111-4111-8111-111111111111',
    record_deleted: false,
  })
  assert.equal(mapped.label, '修改')
  assert.equal(mapped.actorName, '黄彬琳')
  assert.equal(mapped.actingAsRoleLabel, '模拟报价员')
  assert.deepEqual(mapped.changes, [{ field: '单价', before: '0.07', after: '0.09' }])
  assert.equal('before_value' in mapped, false)
  assert.equal('after_value' in mapped, false)
})

test('list rejects unknown tables and missing records', async () => {
  const pool = mockPool(async () => ({ rows: [] }))
  await assert.rejects(
    () => listReferenceChangeLogs(pool, { category: '不存在的表' }),
    (error: unknown) => error instanceof ReferenceDataError && error.code === 'reference_table_unknown',
  )
  await assert.rejects(
    () => listReferenceChangeLogs(pool, { category: '配件表', recordId: '11111111-1111-4111-8111-111111111111' }),
    (error: unknown) => error instanceof ReferenceDataError && error.code === 'reference_record_not_found',
  )
})

test('list joins audit logs to the current table and uses a microsecond cursor', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const pool = mockPool(async (sql, params) => {
    queries.push({ sql, params })
    if (sql.includes('SELECT 1 FROM reference_records')) return { rows: [{ '?column?': 1 }] }
    return {
      rows: [{
        id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        action: 'reference.update',
        acting_as_role: null,
        before_value: { fields: { 单价: '1' } },
        after_value: { fields: { 单价: '2' } },
        created_at: new Date('2026-09-24T07:12:03.627750Z'),
        created_at_cursor: '2026-09-24T07:12:03.627750Z',
        actor_name: '黄彬琳',
        actor_union_id: 'on_admin',
        business_id: 'PJ-14K-1188',
        record_id: '11111111-1111-4111-8111-111111111111',
        record_deleted: false,
      }],
    }
  })

  const listed = await listReferenceChangeLogs(pool, {
    category: '配件表',
    recordId: '11111111-1111-4111-8111-111111111111',
    pageSize: 50,
    afterCreatedAt: '2026-09-24T08:00:00.123456Z',
    afterId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  })
  assert.equal(listed.records.length, 1)
  assert.equal(listed.records[0]?.businessId, 'PJ-14K-1188')
  assert.equal(listed.nextCursor, null)
  const listQuery = queries.find((item) => item.sql.includes('FROM audit_logs a'))
  assert.ok(listQuery)
  assert.match(listQuery.sql, /entity_type = 'reference_record'/)
  assert.match(listQuery.sql, /r\.category = \$1/)
  assert.match(listQuery.sql, /a\.entity_id = \$3/)
  assert.match(listQuery.sql, /to_char\(a\.created_at AT TIME ZONE 'UTC'/)
  assert.match(listQuery.sql, /\(a\.created_at, a\.id\) < \(\$\d+::timestamptz, \$\d+::uuid\)/)
  assert.equal(listQuery.params?.[0], '配件表')
  assert.deepEqual(listQuery.params?.[1], [
    'reference.create',
    'reference.update',
    'reference.delete',
    'reference.images.update',
  ])
  assert.equal(listQuery.params?.[2], '11111111-1111-4111-8111-111111111111')
  assert.equal(listQuery.params?.[3], '2026-09-24T08:00:00.123456Z')
})

test('change-log route is registered on the data workspace router', () => {
  const routes = fs.readFileSync(new URL('./reference-data-routes.ts', import.meta.url), 'utf8')
  assert.match(routes, /\/api\/data\/tables\/:category\/change-logs/)
  assert.match(routes, /listReferenceChangeLogs/)
})
