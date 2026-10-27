import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { buildApp } from './app.js'
import { loadVisibleLaborRow, type LaborQueryRow } from './labor-workspace-access.js'
import { mapLaborDetail } from './labor-workspace-map.js'

const related = { payload: { fields: { 销售价格: '999', 业务报给客户的版费: '888' } }, final_amount: null }

function row(overrides: Partial<LaborQueryRow> = {}): LaborQueryRow {
  return {
    id: 'labor-1', production_quote_id: 'pq-1', feishu_record_id: null, production_record_id: 'order-1',
    supplier_name: null, labor_type: '原始工费', labor_status: '报价处理', contract_status: '未下发',
    quoter_union_id: null, quoter_name: null, purchaser_union_id: null, purchaser_name: null,
    final_amount: null, sync_status: 'synced', created_at: '2026-10-27', updated_at: '2026-10-27',
    fields: { 销售价格: '111', 业务报给客户的版费: '222' },
    ...overrides,
  }
}

function systemRow(payload: unknown) {
  return { ...row({ production_order_payload: payload }), production_source_origin: 'local_production_order' }
}

test('system labor prices use production RMB snapshot and customer fee instead of quote fields', () => {
  const detail = mapLaborDetail(systemRow({ salePrice: 12.5, saleCurrency: 'USD', salePriceRmb: 90, customerVersionFee: 35 }), related)
  assert.equal(detail.salesPrice, '90')
  assert.equal(detail.customerPlateFee, '35')
})

test('system labor without a linked quotation still reads current production prices', () => {
  const detail = mapLaborDetail(systemRow({ salePriceRmb: '72.50', customerVersionFee: '20' }))
  assert.equal(detail.salesPrice, '72.50')
  assert.equal(detail.customerPlateFee, '20')
})

test('system labor preserves explicit zero prices and fees', () => {
  const detail = mapLaborDetail(systemRow({ salePrice: 12, salePriceRmb: 0, customerVersionFee: 0 }), related)
  assert.equal(detail.salesPrice, '0')
  assert.equal(detail.customerPlateFee, '0')
})

test('system labor uses the existing production price fallback for records without an RMB snapshot', () => {
  const detail = mapLaborDetail(systemRow({ saleCurrency: 'CNY', salePrice: 18.5, customerVersionFee: 10 }), related)
  assert.equal(detail.salesPrice, '18.5')
})

test('system labor missing production amounts stays empty instead of using quotation amounts', () => {
  for (const payload of [undefined, null, {}, [], { salePriceRmb: null, salePrice: '', customerVersionFee: null }]) {
    const detail = mapLaborDetail(systemRow(payload), related)
    assert.equal(detail.salesPrice, null)
    assert.equal(detail.customerPlateFee, null)
  }
})

test('original Feishu and legacy sources keep their quotation priority even with a production payload', () => {
  for (const overrides of [{}, { production_source_origin: 'feishu' }, { production_source_origin: 'local_production_order', legacy_labor_id: 'legacy-1' }]) {
    const detail = mapLaborDetail({ ...row({ production_order_payload: { salePriceRmb: 90, customerVersionFee: 35 } }), ...overrides }, related)
    assert.equal(detail.salesPrice, '999')
    assert.equal(detail.customerPlateFee, '888')
  }
  const original = mapLaborDetail(row())
  assert.equal(original.salesPrice, '111')
  assert.equal(original.customerPlateFee, '222')
})

test('labor detail query loads the live system production payload by the direct order id', async () => {
  let sql = ''
  let values: unknown[] = []
  const record = systemRow({ salePriceRmb: 90, customerVersionFee: 35 })
  const pool = { query: async (statement: string, params: unknown[]) => { sql = statement; values = params; return { rows: [record] } } }
  const loaded = await loadVisibleLaborRow(pool as never, 'labor-1', new Set(['quoter']), 'union-quoter')
  assert.match(sql, /pq.payload #>> '{source,origin}' AS production_source_origin/)
  assert.match(sql, /SELECT po.payload FROM production_orders po/)
  assert.match(sql, /po.id = pq.production_order_id/)
  assert.match(sql, /po.deleted_at IS NULL/)
  assert.match(sql, /local_production_order/)
  assert.match(sql, /l.legacy_labor_id IS NULL/)
  assert.deepEqual(values, ['labor-1', 'union-quoter'])
  assert.equal(mapLaborDetail(loaded!, related).salesPrice, '90')
  assert.equal(mapLaborDetail(loaded!, related).customerPlateFee, '35')
})

test('labor detail API reads current production values on each request and preserves original sources', async () => {
  let record: LaborQueryRow = systemRow({ salePrice: 12.5, saleCurrency: 'USD', salePriceRmb: 90, customerVersionFee: 35 })
  const statements: string[] = []
  const query = async (sql: string) => {
    statements.push(sql)
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'union-quoter', name: '测试报价员', user_id: 'user-1', acting_as_role: null }] }
    if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'quoter' }] }
    if (sql.includes('FROM labor_fee_confirmations')) return { rows: [record] }
    return { rows: [] }
  }
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), { query } as never)
  try {
    for (const [next, expectedPrice, expectedFee] of [
      [record, '90', '35'],
      [systemRow({ salePriceRmb: 105, customerVersionFee: 40 }), '105', '40'],
      [systemRow({ salePriceRmb: 0, customerVersionFee: 0 }), '0', '0'],
      [systemRow(null), null, null],
      [row(), '111', '222'],
      [{ ...record, legacy_labor_id: 'legacy-1' }, '111', '222'],
    ] as const) {
      record = next
      const response = await app.inject({ method: 'GET', url: '/api/labor-fee-confirmations/labor-1', headers: { cookie: 'test_session=test' } })
      assert.equal(response.statusCode, 200, response.body)
      assert.equal(response.json().salesPrice, expectedPrice)
      assert.equal(response.json().customerPlateFee, expectedFee)
      assert.equal('production_order_payload' in response.json(), false)
    }
    assert.equal(statements.some((sql) => /^\s*(UPDATE|INSERT|DELETE)/i.test(sql)), false)
  } finally { await app.close() }
})
