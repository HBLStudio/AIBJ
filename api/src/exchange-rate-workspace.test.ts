import assert from 'node:assert/strict'
import test from 'node:test'
import { createExchangeRateWorkspaceRecord, exchangeRateWorkspaceReader, parseExchangeRateWorkspaceFields } from './exchange-rate-workspace.js'
import { createReferenceDataRecord, deleteReferenceDataRecord, updateReferenceDataRecord } from './reference-data-write.js'
import { EXCHANGE_RATE_CATEGORY as category } from '../../shared/exchange-rate-workspace.js'
import { ReferenceDataError } from './reference-data-error.js'

test('monthly workspace validates dates and positive rates without silent rounding or unknown fields', () => {
  assert.deepEqual(parseExchangeRateWorkspaceFields({ 月份: '2026-10', USD汇率: '6.6', EUR汇率: 7.5, AUD汇率: '' }), {
    month: '2026-10', rates: [{ currency: 'USD', rate: 6.6 }, { currency: 'EUR', rate: 7.5 }],
  })
  for (const fields of [null, [], {}, { 月份: '2026-10' }, { 月份: '0000-01', USD汇率: 7 },
    { 月份: '2026-13', USD汇率: 7 }, { 月份: '2026-10', USD汇率: 0 }, { 月份: '2026-10', USD汇率: -1 },
    { 月份: '2026-10', USD汇率: '1e3' }, { 月份: '2026-10', USD汇率: '7.123456789' },
    { 月份: '2026-10', USD汇率: true }, { 月份: '2026-10', USD汇率: Infinity }, { 月份: '2026-10', USD汇率: 1_000_001 },
    { 月份: '2026-10', CNY汇率: 1 }, { 月份: '2026-10', USD汇率: 7, 创建人: '伪造' }]) {
    assert.throws(() => parseExchangeRateWorkspaceFields(fields), /exchange_rate_invalid/)
  }
})

test('all generic read SQL uses the same month view, preserving user parameters', async () => {
  const calls: Array<{ sql: string; values: unknown[] }> = []
  const pool = { query: async (sql: string, values: unknown[]) => { calls.push({ sql, values }); return { rows: [] } } } as never
  const reader = exchangeRateWorkspaceReader(pool)
  await reader.query('SELECT reference_records.id FROM reference_records WHERE category = $1', [category])
  assert.equal(calls[0]?.sql, 'SELECT currency_exchange_rate_workspace_records.id FROM currency_exchange_rate_workspace_records WHERE category = $1')
  assert.deepEqual(calls[0]?.values, [category])
})

test('generic updates and deletes reject fixed rates before connecting to the database', async () => {
  const pool = { connect: async () => { throw new Error('must_not_connect') } } as never
  const actor = { userId: null, unionId: 'on_manager' }
  await assert.rejects(updateReferenceDataRecord(pool, { category, id: 'month-id', fields: { USD汇率: 9 }, sourceVersion: 2, actor }), /exchange_rate_readonly/)
  await assert.rejects(deleteReferenceDataRecord(pool, { category, id: 'month-id', actor }), /exchange_rate_readonly/)
})

test('generic create requires an explicit table editor grant', async () => {
  const pool = { query: async () => ({ rows: [] }), connect: async () => { throw new Error('must_not_connect') } } as never
  await assert.rejects(createReferenceDataRecord(pool, { category, fields: { 月份: '2026-10', USD汇率: '6.6' }, actor: { userId: null, unionId: 'on_viewer' } }), /exchange_rate_forbidden/)
})

function transactionPool(duplicate = false) {
  const calls: string[] = []
  let viewReads = 0
  const client = {
    query: async (sql: string) => {
      calls.push(sql)
      if (sql.includes('SELECT id FROM users')) return { rows: [{ id: 'user-id' }] }
      if (sql.includes('FROM currency_exchange_rate_workspace_records')) {
        viewReads++
        return { rows: viewReads === 1 ? [] : [{ id: 'month-id', category, business_id: '2026-10', source_version: 2, sync_status: 'local', payload: { fields: { 月份: '2026-10', USD汇率: 6.6, EUR汇率: 7.5 } } }] }
      }
      if (duplicate && sql.includes('INSERT INTO currency_exchange_rates') && calls.filter((call) => call.includes('INSERT INTO currency_exchange_rates')).length === 2) throw { code: '23505' }
      return { rows: [] }
    },
    release: () => { calls.push('RELEASE') },
  }
  const pool = { query: async () => ({ rows: [{ category, permission: 'edit', manager: false }] }), connect: async () => client } as never
  return { pool, calls }
}

test('multi currency create writes one audit entry and commits without external outbox', async () => {
  const { pool, calls } = transactionPool()
  const record = await createExchangeRateWorkspaceRecord(pool, { fields: { 月份: '2026-10', USD汇率: '6.6', EUR汇率: '7.5' }, actor: { userId: 'user-id', unionId: 'on_manager' } })
  assert.equal(record.values.USD汇率, '6.6')
  assert.equal(calls.filter((sql) => sql.includes('INSERT INTO currency_exchange_rates')).length, 2)
  assert.equal(calls.filter((sql) => sql.includes('INSERT INTO audit_logs')).length, 1)
  assert.equal(calls.some((sql) => sql.includes('outbox_messages')), false)
  assert.deepEqual(calls.slice(-2), ['COMMIT', 'RELEASE'])
})

test('a duplicate currency rolls back the complete multi currency submission', async () => {
  const { pool, calls } = transactionPool(true)
  await assert.rejects(createExchangeRateWorkspaceRecord(pool, { fields: { 月份: '2026-10', USD汇率: '6.6', EUR汇率: '7.5' }, actor: { userId: 'user-id', unionId: 'on_manager' } }), (error) => error instanceof ReferenceDataError && error.statusCode === 409 && error.message === 'exchange_rate_exists')
  assert.equal(calls.includes('COMMIT'), false)
  assert.deepEqual(calls.slice(-2), ['ROLLBACK', 'RELEASE'])
})
