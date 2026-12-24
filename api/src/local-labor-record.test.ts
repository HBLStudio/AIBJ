import assert from 'node:assert/strict'
import test from 'node:test'
import { ensureLocalLaborRecord } from './local-labor-record.js'

function mockClient(client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }> }) {
  return client as unknown as Parameters<typeof ensureLocalLaborRecord>[0]
}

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
    mockClient({
      query: async (sql, params) => {
        queries.push({ sql, params })
        if (sql.includes('SELECT id, name FROM users')) return { rows: [{ id: 'user-quoter', name: '报价员' }] }
        if (sql.includes('pg_advisory_xact_lock')) return { rows: [] }
        if (sql.includes('FROM production_quotes pq')) return { rows: [] }
        if (sql.includes('INSERT INTO production_quotes')) return { rows: [{ id: 'pq-local-1' }] }
        if (sql.includes('INSERT INTO labor_fee_confirmations')) return { rows: [{ id: 'labor-local-1' }] }
        return { rows: [] }
      },
    }),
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
    mockClient({
      query: async (sql, params) => {
        queries.push({ sql, params })
        if (sql.includes('SELECT id, name FROM users')) return { rows: [{ id: 'user-quoter', name: '报价员' }] }
        if (sql.includes('pg_advisory_xact_lock')) return { rows: [] }
        if (sql.includes('FROM production_quotes pq')) return { rows: [] }
        if (sql.includes('INSERT INTO production_quotes')) return { rows: [{ id: 'pq-skip' }] }
        return { rows: [] }
      },
    }),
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

test('copies the latest matching approved sample only when creating a new bulk labor record', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  let savedPayload: Record<string, unknown> = {}
  let savedSupplier = input.supplierName
  await ensureLocalLaborRecord(
    mockClient({
      query: async (sql, params) => {
        queries.push({ sql, params })
        if (sql.includes('SELECT id, name FROM users')) return { rows: [{ id: 'user-quoter', name: '报价员' }] }
        if (sql.includes('pg_advisory_xact_lock')) return { rows: [] }
        if (sql.includes('FOR SHARE OF pq, l')) return { rows: [{ id: 'sample-quote' }] }
        if (sql.includes('SELECT payload, supplier_name, purchaser_union_id FROM production_quotes')) {
          return { rows: [{ payload: savedPayload, supplier_name: savedSupplier, purchaser_union_id: input.purchaserUnionId }] }
        }
        if (sql.includes('UPDATE production_quotes SET payload = $2, supplier_name')) {
          savedPayload = params?.[1] as Record<string, unknown>; savedSupplier = String(params?.[2]); return { rows: [] }
        }
        if (sql.includes('FROM production_quotes pq')) return { rows: [] }
        if (sql.includes('FROM labor_fee_confirmations l')) return { rows: [{
          labor_id: 'sample-labor', production_quote_id: 'sample-quote',
          fields: { SKU: 'TEST-PROD-04', 材质: 'S925', 款式: '样品款式', 供应商: [{ text: '样品供应商' }], 工费: 10, 数量: 1, 订单类型: ['样品'], 业务员: [{ id: 'on-sales' }], 报价单ID: 'sample-source', 老板已确认的时间: 1790000000000 },
          final_amount: '25.00', final_price: '10.00', final_plate_fee: '3.00', approved_at: '2026-11-05T01:00:00.000Z', detail_rows: [{ id: 'fee-row', groupKey: '执抛费', unitPrice: '2', quantity: '1' }],
        }] }
        if (sql.includes('INSERT INTO production_quotes')) {
          savedPayload = JSON.parse(String(params?.[4]))
          return { rows: [{ id: 'pq-bulk' }] }
        }
        if (sql.includes('INSERT INTO labor_fee_confirmations')) return { rows: [{ id: 'labor-bulk' }] }
        return { rows: [] }
      },
    }),
    { ...input, order: { ...input.order, orderType: '大货', payload: { ...input.order.payload, orderQuantity: 40 } } },
  )
  const matchQuery = queries.find(({ sql }) => sql.includes('FROM labor_fee_confirmations l'))
  assert.equal(matchQuery?.params?.[0], 'FOLLOWER-TEST-04')
  assert.equal(matchQuery?.params?.[1], 'on-sales')
  const quoteUpdate = queries.find(({ sql }) => sql.includes('UPDATE production_quotes SET payload = $2, supplier_name'))
  const payload = quoteUpdate?.params?.[1] as { fields: Record<string, unknown>; source: { design_sample_match: { labor_id: string } } }
  assert.equal(payload.fields.款式, '样品款式')
  assert.equal(payload.fields.数量, 40)
  assert.deepEqual(payload.fields.订单类型, ['大货'])
  assert.equal(payload.source.design_sample_match.labor_id, 'sample-labor')
  assert.equal(quoteUpdate?.params?.[2], '样品供应商')
  assert.equal(Object.hasOwn(payload.fields, '报价单ID'), false)
  assert.equal(Object.hasOwn(payload.fields, '老板已确认的时间'), false)
  const contractInsert = queries.find(({ sql }) => sql.includes('INSERT INTO supplier_contracts'))
  assert.equal(contractInsert?.params?.[1], '样品供应商')
  const copiedDetails = queries.find(({ sql }) => sql.includes('INSERT INTO labor_detail_sets'))
  assert.equal(copiedDetails?.params?.[0], 'labor-bulk')
  assert.equal(JSON.parse(String(copiedDetails?.params?.[1]))[0].id, 'fee-row')
  assert.equal(queries.find(({ sql }) => sql.includes('final_plate_fee = $4'))?.params?.[3], '3.00')
  assert.equal(queries.some(({ sql, params }) => sql.includes('UPDATE labor_fee_confirmations SET final_amount') && params?.[1] === '25.00'), true)
})

test('reuses an existing local quote and confirmation instead of duplicating records', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const result = await ensureLocalLaborRecord(
    mockClient({
      query: async (sql, params) => {
        queries.push({ sql, params })
        if (sql.includes('SELECT id, name FROM users')) return { rows: [{ id: 'user-quoter', name: '报价员' }] }
        if (sql.includes('pg_advisory_xact_lock')) return { rows: [] }
        if (sql.includes('FROM production_quotes pq')) return { rows: [{ id: 'pq-existing', labor_id: 'labor-existing', contract_status: '未下发' }] }
        return { rows: [] }
      },
    }),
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

test('reuses the original local labor after an issued contract and merges later duplicate chains', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const result = await ensureLocalLaborRecord(
    mockClient({
      query: async (sql, params) => {
        queries.push({ sql, params })
        if (sql.includes('SELECT id, name FROM users')) return { rows: [{ id: 'user-quoter', name: '报价员' }] }
        if (sql.includes('pg_advisory_xact_lock')) return { rows: [] }
        // The old implementation excluded issued contracts and therefore sees
        // no existing row. The fixed implementation must inspect the complete
        // local chain and choose the earliest quote.
        if (sql.includes("COALESCE(pq.contract_status, '') NOT IN ('已下发', '已变更')")) return { rows: [] }
        if (sql.includes('FROM production_quotes pq') && sql.includes('production_order_id = $1')) return {
          rows: [
            {
              id: 'pq-original', labor_id: 'labor-original', contract_id: 'contract-original',
              contract_status: '已下发', created_at: '2026-11-09T00:00:00.000Z',
              quote_payload: { fields: { 工费: 46, 报价备注: '原报价' } },
              labor_snapshot: { fields: { 工费: 46, 确认工费状态: '退回跟单' } },
              contract_payload: { fields: { 工费: 46, 合同状态: '已下发' } },
            },
            {
              id: 'pq-duplicate', labor_id: 'labor-duplicate', contract_id: 'contract-duplicate',
              contract_status: '已下发', created_at: '2026-11-12T00:00:00.000Z',
              quote_payload: { fields: { 工费: 43, 报价备注: '重复报价' } },
              labor_snapshot: { fields: { 工费: 43, 确认工费状态: '审核通过' } },
              contract_payload: { fields: { 工费: 43, 合同状态: '已下发' } },
            },
          ],
        }
        return { rows: [] }
      },
    }),
    {
      ...input,
      order: {
        ...input.order,
        payload: { ...input.order.payload, workflowEntry: 'labor', followerSku: 'NEW-FOLLOWER-SKU', followerRequirements: '重新提交的生产要求' },
      },
      preserveSavedDrafts: true,
    },
  )

  assert.deepEqual(result, { productionQuoteId: 'pq-original', laborId: 'labor-original' })
  assert.equal(queries.some((item) => item.sql.includes('INSERT INTO production_quotes')), false)
  assert.equal(queries.some((item) => item.sql.includes('UPDATE production_quotes') && item.params?.[0] === 'pq-original'), true)
  assert.equal(queries.some((item) => item.sql.includes('UPDATE production_quotes') && item.params?.[0] === 'pq-duplicate'), true)
  assert.equal(queries.some((item) => item.sql.includes('UPDATE labor_fee_confirmations') && item.params?.[0] === 'labor-duplicate'), true)
  assert.equal(queries.some((item) => item.sql.includes('UPDATE supplier_contracts') && item.params?.[0] === 'contract-duplicate'), true)
  const quoteUpdate = queries.find((item) => item.sql.includes('UPDATE production_quotes') && item.sql.includes('effective_quoter_union_id'))
  const fields = JSON.parse(String(quoteUpdate?.params?.[4])) as Record<string, unknown>
  assert.equal(fields.工费, 46)
  assert.equal(fields.报价备注, '原报价')
  assert.equal(fields.SKU, 'NEW-FOLLOWER-SKU')
  assert.equal(fields.生产要求, '重新提交的生产要求')
  assert.equal(fields.供应商, input.supplierName)
})

test('marks the original labor confirmation void when the follower skips labor after a return', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const result = await ensureLocalLaborRecord(
    mockClient({
      query: async (sql, params) => {
        queries.push({ sql, params })
        if (sql.includes('SELECT id, name FROM users')) return { rows: [{ id: 'user-quoter', name: '报价员' }] }
        if (sql.includes('pg_advisory_xact_lock')) return { rows: [] }
        if (sql.includes('FROM production_quotes pq') && sql.includes('production_order_id = $1')) return {
          rows: [{
            id: 'pq-original', labor_id: 'labor-original', contract_id: 'contract-original',
            contract_status: '已下发', created_at: '2026-11-09T00:00:00.000Z',
            quote_payload: { fields: { 工费: 46 } },
            labor_snapshot: { fields: { 工费: 46, 确认工费状态: '退回跟单' } },
            contract_payload: { fields: { 合同状态: '已下发' } },
          }],
        }
        return { rows: [] }
      },
    }),
    { ...input, needLaborConfirmation: false, preserveSavedDrafts: true },
  )

  assert.deepEqual(result, { productionQuoteId: 'pq-original', laborId: null })
  assert.equal(queries.some((item) => item.sql.includes('INSERT INTO production_quotes')), false)
  const voidLabor = queries.find((item) => item.sql.includes('UPDATE labor_fee_confirmations') && item.sql.includes('deleted_at'))
  assert.equal(voidLabor?.params?.[0], 'labor-original')
  assert.match(String(voidLabor?.sql), /status = '作废'/)
  assert.equal(queries.some((item) => item.sql.includes('INSERT INTO supplier_contracts')), true)
})
