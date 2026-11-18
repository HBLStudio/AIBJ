import assert from 'node:assert/strict'
import test from 'node:test'
import { assertProductionLaborReady, lockProductionOrdersByQuoteIds, syncProductionLaborSupplier } from './production-labor-entry.js'

test('labor actions and contract issue lock production before downstream records', async () => {
  const calls: Array<{ sql: string; params?: unknown[] }> = []
  const client = { query: async (sql: string, params?: unknown[]) => {
    calls.push({ sql, params })
    return { rows: sql.includes('SELECT DISTINCT po.id::text AS id') ? [{ id: 'order-a' }, { id: 'order-b' }] : [] }
  } } as never
  await lockProductionOrdersByQuoteIds(client, ['quote-a', 'quote-b', 'quote-a'])
  assert.deepEqual(calls[0]?.params, [['quote-a', 'quote-b']])
  assert.equal(calls[0]?.sql.includes("workflowEntry"), false)
  assert.deepEqual(calls.filter(({ sql }) => sql.includes('pg_advisory_xact_lock')).map(({ params }) => params?.[0]), ['order-a', 'order-b'])
  assert.deepEqual(calls.filter(({ sql }) => sql.includes('FOR UPDATE')).map(({ params }) => params?.[0]), ['order-a', 'order-b'])
  assert.ok(calls.findLastIndex(({ sql }) => sql.includes('pg_advisory_xact_lock')) < calls.findIndex(({ sql }) => sql.includes('FOR UPDATE')))
})
import { applyProductionAction } from './production-order-actions.js'
import { SUPPLIER_ROSTER_NAME_FIELD, SUPPLIER_ROSTER_PURCHASER_FIELD } from '../../shared/reference-config.js'

test('direct labor review needs a follower, supplier and purchaser; normal orders are unchanged', async () => {
  for (const [row, error] of [
    [undefined, null],
    [{ handler_union_id: null, supplier: '', purchaser: null }, 'production_order_labor_handler_required'],
    [{ handler_union_id: 'on-follower', supplier: '', purchaser: null }, 'production_order_labor_supplier_required'],
    [{ handler_union_id: 'on-follower', supplier: '供应商', purchaser: null }, 'production_order_purchaser_missing'],
    [{ handler_union_id: 'on-follower', supplier: '供应商', purchaser: 'on-purchaser' }, null],
  ] as const) {
    const client = { query: async () => ({ rows: row ? [row] : [] }) } as never
    if (error) await assert.rejects(assertProductionLaborReady(client, 'pq', true), new RegExp(error))
    else await assertProductionLaborReady(client, 'pq', true)
  }
  await assertProductionLaborReady({ query: async () => ({ rows: [{ handler_union_id: 'on-follower', supplier: '', purchaser: null }] }) } as never, 'pq', false)
})

test('supplier completion updates the same production, labor and contract with roster purchaser', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const client = { query: async (sql: string, params?: unknown[]) => {
    queries.push({ sql, params })
    if (sql.includes('SELECT po.id')) return { rows: [{ id: 'production', workflow_entry: 'labor' }] }
    if (sql.includes('FROM reference_records r')) return { rows: [{ payload: { fields: { [SUPPLIER_ROSTER_NAME_FIELD]: '花名册供应商', [SUPPLIER_ROSTER_PURCHASER_FIELD]: 'on-purchaser' } }, purchaser_union_id: 'on-purchaser', purchaser_name: '采购员' }] }
    return { rows: [] }
  } } as never
  await syncProductionLaborSupplier(client, 'pq', { 修改供应商: '花名册供应商' })
  const quote = queries.find(({ sql }) => sql.includes('UPDATE production_quotes'))!
  assert.deepEqual(quote.params?.slice(0, 3), ['pq', '花名册供应商', 'on-purchaser'])
  assert.equal(queries.filter(({ sql }) => sql.startsWith('UPDATE')).length, 4)
  queries.length = 0
  await assert.rejects(syncProductionLaborSupplier(client, 'pq', { 修改供应商: '无效供应商' }), /production_order_supplier_invalid/)
  assert.equal(queries.some(({ sql }) => sql.startsWith('UPDATE')), false)
  queries.length = 0
  await syncProductionLaborSupplier(client, 'pq', { 修改供应商: '' })
  assert.equal(queries.find(({ sql }) => sql.includes('UPDATE production_quotes'))?.params?.[2], null)
})

test('supplier completion updates quote, labor and contract even without a labor production order', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const client = { query: async (sql: string, params?: unknown[]) => {
    queries.push({ sql, params })
    if (sql.includes('SELECT po.id')) return { rows: [] }
    if (sql.includes('FROM reference_records r')) {
      return {
        rows: [{
          payload: { fields: { [SUPPLIER_ROSTER_NAME_FIELD]: '无生产单供应商', [SUPPLIER_ROSTER_PURCHASER_FIELD]: 'on-purchaser' } },
          purchaser_union_id: 'on-purchaser',
          purchaser_name: '采购员',
        }],
      }
    }
    return { rows: [] }
  } } as never

  await syncProductionLaborSupplier(client, 'pq-without-order', { 修改供应商: '无生产单供应商' })

  assert.equal(queries.some(({ sql }) => sql.startsWith('UPDATE production_orders')), false)
  assert.equal(queries.filter(({ sql }) => sql.startsWith('UPDATE')).length, 3)
  assert.equal(queries.some(({ sql }) => sql.includes('UPDATE production_quotes')), true)
  assert.equal(queries.some(({ sql }) => sql.includes('UPDATE labor_fee_confirmations')), true)
  assert.equal(queries.some(({ sql }) => sql.includes('UPDATE supplier_contracts')), true)
})

test('supplier completion rejects conflicting roster assignment before any linked update', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const client = { query: async (sql: string, params?: unknown[]) => {
    queries.push({ sql, params })
    if (sql.includes('SELECT po.id')) return { rows: [{ id: 'production', workflow_entry: 'labor' }] }
    if (sql.includes('FROM reference_records r')) {
      return {
        rows: [
          { payload: { fields: { [SUPPLIER_ROSTER_NAME_FIELD]: '冲突供应商', [SUPPLIER_ROSTER_PURCHASER_FIELD]: 'on-a' } }, purchaser_union_id: 'on-a', purchaser_name: '采购员甲' },
          { payload: { fields: { [SUPPLIER_ROSTER_NAME_FIELD]: '冲突供应商', [SUPPLIER_ROSTER_PURCHASER_FIELD]: 'on-b' } }, purchaser_union_id: 'on-b', purchaser_name: '采购员乙' },
        ],
      }
    }
    return { rows: [] }
  } } as never

  await assert.rejects(
    syncProductionLaborSupplier(client, 'pq-conflicting-supplier', { 修改供应商: '冲突供应商' }),
    /production_order_supplier_invalid/,
  )
  assert.equal(queries.some(({ sql }) => sql.startsWith('UPDATE')), false)
})

test('normal labor records do not change production supplier assignment', async () => {
  let count = 0
  await syncProductionLaborSupplier({
    query: async (sql: string) => {
      count++
      return sql.includes('SELECT po.id') ? { rows: [{ id: 'normal-production', workflow_entry: 'normal' }] } : { rows: [] }
    },
  } as never, 'normal-pq', { 修改供应商: '供应商' })
  assert.equal(count, 1)
})

for (const role of ['design_dev', 'quoter']) test(role + ' supplements a follower without rewinding labor or changing bulk quantity', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const client = { query: async (sql: string, params?: unknown[]) => {
    queries.push({ sql, params })
    if (sql.includes('SELECT DISTINCT r.code')) return { rows: [{ code: role }] }
    if (sql.includes('SELECT po.id, po.feishu_record_id')) return { rows: [{ id: 'production', feishu_record_id: null, create_method: 'manual', order_type: '大货', void_status: null, cad_result: null, sample_result: null, remake_result: null, shipped: null, contract_exported_at: null, handler_union_id: null, salesperson_union_id: 'on-creator', workflow_status: '工费确认中', payload: { workflowEntry: 'labor', needsCadConfirmation: true, sku: 'NORMAL-SKU', orderQuantity: 100, needsMold: true } }] }
    if (sql.includes('SELECT u.name FROM users u')) return { rows: [{ name: '跟单员' }] }
    return { rows: [] }
  }, release() {} }
  const pool = { query: async () => ({ rows: [{ code: role }] }), connect: async () => client } as never
  const result = await applyProductionAction(pool, 'production', { userId: 'creator', unionId: 'on-creator', grayEnabled: true }, 'confirm_order', { handlerId: 'on-follower', orderType: '样品', orderQuantity: 1 }, true)
  assert.equal(result.workflow_status, '工费确认中')
  const update = queries.find(({ sql }) => sql.startsWith('UPDATE production_orders'))!
  const payload = update.params?.[1] as Record<string, unknown>
  assert.equal(payload.handlerId, 'on-follower')
  assert.equal(payload.orderQuantity, 100)
  assert.equal(payload.sku, 'NORMAL-SKU')
  assert.doesNotMatch(update.sql, /order_type =/)
  assert.equal(queries.some(({ sql }) => sql.includes('UPDATE labor_fee_confirmations')), true)
})
