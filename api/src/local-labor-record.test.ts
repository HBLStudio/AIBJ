import assert from 'node:assert/strict'
import test from 'node:test'
import { ensureLocalLaborRecord } from './local-labor-record.js'

const input = {
  order: {
    id: 'po-local-1',
    sku: 'TEST-PROD-04',
    orderType: '样品',
    handlerUnionId: null,
    salespersonUnionId: 'on-sales',
    payload: {
      followerSku: 'FOLLOWER-TEST-04',
      material: 'S925',
      style: '戒指',
      productionRequirements: '测试生产要求',
      followerRequirements: '跟单填写的生产要求',
      orderQuantity: 4,
      productImages: [],
      cadImages: [{ asset_id: 'asset-cad-1', name: 'cad.png' }],
    },
  },
  supplierName: '宝银珠宝(黄铜)',
  quoterUnionId: 'on-quoter',
  purchaserUnionId: 'on-purchaser',
  purchaserName: '采购员',
  needLaborConfirmation: true,
}

test('creates an idempotent local labor and contract chain without Feishu ids', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const result = await ensureLocalLaborRecord(
    {
      query: async (sql, params) => {
        queries.push({ sql, params })
        if (sql.includes('SELECT id, name FROM users')) return { rows: [{ id: 'user-quoter', name: '报价员' }] }
        if (sql.includes('pg_advisory_xact_lock')) return { rows: [] }
        if (sql.includes('FROM production_quotes pq')) return { rows: [] }
        if (sql.includes('INSERT INTO production_quotes')) return { rows: [{ id: 'pq-local-1' }] }
        if (sql.includes('INSERT INTO labor_fee_confirmations')) return { rows: [{ id: 'labor-local-1' }] }
        return { rows: [] }
      },
    },
    input,
  )

  assert.deepEqual(result, { productionQuoteId: 'pq-local-1', laborId: 'labor-local-1' })
  const quoteInsert = queries.find((item) => item.sql.includes('INSERT INTO production_quotes'))
  assert.equal(quoteInsert?.params?.[0], 'po-local-1')
  assert.equal(quoteInsert?.params?.[2], 'on-purchaser')
  assert.equal(quoteInsert?.params?.[5], '报价处理')
  assert.match(String(quoteInsert?.sql), /VALUES \('local', 'production_orders', NULL, NULL/)
  const payload = JSON.parse(String(quoteInsert?.params?.[4])) as { source?: { origin?: string }; fields?: Record<string, unknown> }
  assert.equal(payload.source?.origin, 'local_production_order')
  assert.equal(payload.fields?.SKU, 'FOLLOWER-TEST-04')
  assert.equal(payload.fields?.生产要求, '跟单填写的生产要求')
  assert.equal(payload.fields?.材质, 'S925')
  assert.equal(payload.fields?.款式, '戒指')
  assert.equal(payload.fields?.确认工费状态, '报价处理')
  const laborInsert = queries.find((item) => item.sql.includes('INSERT INTO labor_fee_confirmations'))
  assert.deepEqual(JSON.parse(String(laborInsert?.params?.[2])), { fields: payload.fields })
  assert.equal(queries.some((item) => item.sql.includes('INSERT INTO supplier_contracts')), true)
})

test('creates an approved contract path without a labor queue row when confirmation is skipped', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const result = await ensureLocalLaborRecord(
    {
      query: async (sql, params) => {
        queries.push({ sql, params })
        if (sql.includes('SELECT id, name FROM users')) return { rows: [{ id: 'user-quoter', name: '报价员' }] }
        if (sql.includes('pg_advisory_xact_lock')) return { rows: [] }
        if (sql.includes('FROM production_quotes pq')) return { rows: [] }
        if (sql.includes('INSERT INTO production_quotes')) return { rows: [{ id: 'pq-skip' }] }
        return { rows: [] }
      },
    },
    { ...input, needLaborConfirmation: false },
  )

  assert.deepEqual(result, { productionQuoteId: 'pq-skip', laborId: null })
  assert.equal(queries.some((item) => item.sql.includes('INSERT INTO labor_fee_confirmations')), false)
  assert.equal(queries.some((item) => item.sql.includes('INSERT INTO supplier_contracts')), true)
  assert.equal(queries.find((item) => item.sql.includes('INSERT INTO production_quotes'))?.params?.[5], '审核通过')
  const contract = queries.find((item) => item.sql.includes('INSERT INTO supplier_contracts'))
  const fields = JSON.parse(String(contract?.params?.[2])).fields
  assert.equal(fields.材质, 'S925')
  assert.equal(fields.款式, '戒指')
})

test('reuses an existing local quote and confirmation instead of duplicating records', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const result = await ensureLocalLaborRecord(
    {
      query: async (sql, params) => {
        queries.push({ sql, params })
        if (sql.includes('SELECT id, name FROM users')) return { rows: [{ id: 'user-quoter', name: '报价员' }] }
        if (sql.includes('pg_advisory_xact_lock')) return { rows: [] }
        if (sql.includes('FROM production_quotes pq')) return { rows: [{ id: 'pq-existing', labor_id: 'labor-existing', contract_status: '未下发' }] }
        return { rows: [] }
      },
    },
    input,
  )

  assert.deepEqual(result, { productionQuoteId: 'pq-existing', laborId: 'labor-existing' })
  assert.equal(queries.some((item) => item.sql.includes('INSERT INTO production_quotes')), false)
  assert.equal(queries.some((item) => item.sql.includes('INSERT INTO labor_fee_confirmations')), false)
  assert.equal(queries.some((item) => item.sql.includes('UPDATE production_quotes')), true)
  const laborUpdate = queries.find((item) => item.sql.includes('UPDATE labor_fee_confirmations'))
  assert.equal(laborUpdate?.params?.[0], 'labor-existing')
  assert.equal(laborUpdate?.params?.[1] && JSON.parse(String(laborUpdate.params[1])).fields?.确认工费状态, '报价处理')
  assert.equal(queries.some((item) => item.sql.includes('INSERT INTO supplier_contracts')), true)
})
