import '../shared/load-env.js'
import assert from 'node:assert/strict'
import { Pool } from 'pg'
import { loadConfig } from '../shared/config.js'
import { EXCHANGE_RATE_CATEGORY as category } from '../shared/exchange-rate-workspace.js'
import { listReferenceDataRecords, listReferenceDataTables, listReferenceDuplicateIds } from '../api/src/reference-data.js'
import { listReferenceChangeLogs } from '../api/src/reference-data-change-log.js'
import { createReferenceDataRecord } from '../api/src/reference-data-write.js'
import { getDataTablePermissions } from '../api/src/data-table-permissions.js'

const config = loadConfig()
if (!config.DATABASE_URL) throw new Error('DATABASE_URL is required')
const pool = new Pool({ connectionString: config.DATABASE_URL })
const client = await pool.connect()
try {
  await client.query('BEGIN')
  const expected: Array<[string, number[], number[]]> = [
    ['2024', [7, 7.1, 7.1, 7.2, 7.2, 7.2, 7.2, 7.2, 7, 7, 7.1, 7.2], [7.7, 7.8, 7.8, 7.7, 7.9, 7.8, 7.8, 7.8, 7.8, 7.7, 7.7, 7.6]],
    ['2025', [7.2, 7.2, 7.2, 7.2, 7.2, 7.1, 7.1, 7.1, 7.1, 7.1, 7.1, 7], [7.5, 7.6, 7.8, 8.2, 8.2, 8.4, 8.2, 8.3, 8.4, 8.2, 8.2, 8.2]],
    ['2026', [6.9, 6.9, 6.8, 6.8, 6.8, 6.7, 6.7, 6.7, 6.7, 6.6], [8.2, 8.1, 8, 8, 7.9, 7.8, 7.7, 7.7, 7.7, 7.5]],
  ]
  const historical = await client.query<{ month: string; currency: string; rate: string }>(
    "SELECT to_char(effective_month, 'YYYY-MM') AS month, currency, rate_to_rmb::text AS rate FROM currency_exchange_rates WHERE effective_month BETWEEN DATE '2024-01-01' AND DATE '2026-10-01' AND currency IN ('USD', 'EUR')",
  )
  assert.equal(historical.rows.length, 68)
  for (const [year, usd, eur] of expected) {
    for (let index = 0; index < usd.length; index++) {
      const month = year + '-' + String(index + 1).padStart(2, '0')
      for (const [currency, rate] of [['USD', usd[index]], ['EUR', eur[index]]] as const) {
        assert.equal(Number(historical.rows.find((row) => row.month === month && row.currency === currency)?.rate), rate, month + ' ' + currency)
      }
    }
  }
  const tables = await listReferenceDataTables(client)
  assert.equal(tables.find((table) => table.category === category)?.total, 34)
  const list = await listReferenceDataRecords(client, category, { pageSize: 200 })
  assert.equal(list.total, 34)
  assert.equal(list.records[0]?.businessId, '2026-10')
  assert.equal(list.records.at(-1)?.businessId, '2024-01')
  assert.ok(list.filterFields.some((field) => field.label === 'USD汇率' && field.type === 'number'))
  const filtered = await listReferenceDataRecords(client, category, { search: '2026-10', duplicateKeyFields: ['USD汇率'] })
  assert.equal(Number(filtered.records[0]?.values.EUR汇率), 7.5)
  assert.equal(filtered.total, 1)
  const sorted = await listReferenceDataRecords(client, category, { sortField: 'USD汇率', sortDirection: 'asc', groupField: 'EUR汇率' })
  assert.ok(sorted.records.length)
  const duplicates = await listReferenceDuplicateIds(client, category, ['USD汇率'])
  assert.ok(duplicates.ids.length > 0)
  await listReferenceChangeLogs(client, { category, recordId: list.records[0]!.id })
  const manager = await client.query<{ id: string; feishu_union_id: string; name: string }>(
    'SELECT u.id, u.feishu_union_id, u.name FROM data_permission_managers m JOIN users u ON u.feishu_union_id = m.union_id WHERE u.is_active = true ORDER BY u.name',
  )
  const user = manager.rows.find((row) => row.name === '黄彬琳')
  assert.ok(user, '黄彬琳 must retain the fixed permission-management membership')
  const access = await getDataTablePermissions(client, { unionId: user.feishu_union_id })
  assert.equal(access.get(category)?.canManage, true)
  assert.equal(access.get(category)?.canRead, true)
  // 管理者默认无编辑权；本次验证显式授权，并随外层事务一起回滚。
  await client.query("INSERT INTO data_table_grants (category, union_id, permission) VALUES ($1, $2, 'edit') ON CONFLICT DO NOTHING", [category, user.feishu_union_id])
  assert.equal((await getDataTablePermissions(client, { unionId: user.feishu_union_id })).get(category)?.canEdit, true)
  const existing = await client.query("SELECT 1 FROM currency_exchange_rates WHERE effective_month = DATE '9998-12-01'")
  assert.equal(existing.rows.length, 0, 'verification month must be unused')
  // 所有新增、补充和日志均在外层事务中回滚，不留下测试数据。
  const testClient = {
    query: (sql: string, values?: unknown[]) => client.query(
      sql === 'BEGIN' ? 'SAVEPOINT exchange_rate_verification'
        : sql === 'COMMIT' ? 'RELEASE SAVEPOINT exchange_rate_verification'
          : sql === 'ROLLBACK' ? 'ROLLBACK TO SAVEPOINT exchange_rate_verification' : sql,
      values,
    ),
    release: () => undefined,
  }
  const testPool = { query: client.query.bind(client), connect: async () => testClient } as unknown as Pool
  const actor = { userId: user.id, unionId: user.feishu_union_id }
  const created = await createReferenceDataRecord(testPool, { category, fields: { 月份: '9998-12', EUR汇率: '7.5' }, actor })
  await assert.rejects(createReferenceDataRecord(testPool, { category, fields: { 月份: '9998-12', USD汇率: '6.6', EUR汇率: '7.6' }, actor }), /exchange_rate_exists/)
  assert.equal((await client.query("SELECT 1 FROM currency_exchange_rates WHERE effective_month = DATE '9998-12-01' AND currency = 'USD'")).rows.length, 0)
  const added = await createReferenceDataRecord(testPool, { category, fields: { 月份: '9998-12', USD汇率: '6.6', AUD汇率: '4.2' }, actor })
  assert.equal(added.id, created.id)
  assert.equal(Number(added.values.EUR汇率), 7.5)
  const logs = await listReferenceChangeLogs(client, { category, recordId: created.id })
  assert.equal(logs.records.length, 2)
  assert.equal(logs.records[0]?.actorName, user.name)
  console.log('Verified 68 historical rates, 34 monthly rows, filters/sort/groups/duplicates, fixed manager and explicit editor permission, atomic create/supplement, immutable conflicts and audit logs; test grant and writes rolled back.')
} finally {
  await client.query('ROLLBACK')
  client.release()
  await pool.end()
}
