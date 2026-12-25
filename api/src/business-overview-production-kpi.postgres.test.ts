import assert from 'node:assert/strict'
import test from 'node:test'
import { Client } from 'pg'
import { TEST_RECORD_OWNER_FIELD, TEST_RECORD_OWNER_UNION_ID } from '../../shared/test-records.js'
import { loadProductionKpi } from './business-overview-production-kpi.js'

const isolatedUrl = process.env.AIBJ_TEST_MODE === '1' && process.env.NODE_ENV === 'test' ? process.env.DATABASE_URL : undefined

test('production KPI counts Beijing months, valid final events, distinct SKU and current personnel in PostgreSQL', {
  skip: !isolatedUrl,
}, async () => {
  const url = new URL(isolatedUrl!)
  assert.equal(url.hostname, '127.0.0.1')
  assert.match(url.pathname, /^\/aibj_ci_[0-9a-f]{16}$/)
  const client = new Client({ connectionString: isolatedUrl })
  await client.connect()
  try {
    await client.query('BEGIN')
    for (const table of ['users', 'quotes', 'production_orders', 'production_quotes', 'labor_fee_confirmations', 'supplier_contracts', 'audit_logs']) {
      await client.query('CREATE TEMP TABLE ' + table + ' (LIKE public.' + table + ' INCLUDING DEFAULTS) ON COMMIT DROP')
    }
    const beforeMidnight = '2026-01-31T15:59:59Z'
    const midnight = '2026-01-31T16:00:00Z'
    const feb = '2026-02-13T04:00:00Z'
    const mar = '2026-03-03T04:00:00Z'
    const testPayload = JSON.stringify({ [TEST_RECORD_OWNER_FIELD]: TEST_RECORD_OWNER_UNION_ID })
    const record = await client.query<{ id: string }>(`INSERT INTO production_orders
      (quote_version, create_method, sku, order_type, workflow_status, salesperson_union_id, handler_union_id, payload)
      VALUES (1, 'manual', 'JZ-01', '样品', '工费确认中', 'sales-a', 'follower-a', '{}'),
             (1, 'manual', '旧SKU', '样品', '待合同下单', 'sales-b', 'follower-b', '{"followerSku":"jz-01"}'),
             (1, 'manual', 'JZ-01', '大货', '待合同下单', 'sales-a', 'follower-a', '{}'),
             (1, 'manual', 'JZ-02', '大货', '已作废', 'sales-a', 'follower-a', '{}'),
             (1, 'manual', 'JZ-03', '样品', '待确认供应商', 'sales-b', 'follower-b', '{}'),
             (1, 'manual', 'JZ-04', '样品', '工费确认中', 'sales-b', 'follower-b', $1::jsonb),
             (1, 'manual', '', '样品', '工费确认中', 'sales-b', 'follower-b', '{}'),
             (1, 'manual', 'JZ-05', '串珠款', '工费确认中', 'sales-b', 'follower-b', '{}'),
             (1, 'manual', 'JZ-06', '大货', '工费确认中', 'sales-b', 'follower-b', '{}'),
             (1, 'manual', 'JZ-07', '大货', '工费确认中', 'sales-b', 'follower-b', '{}')
      RETURNING id`, [testPayload])
    const testQuote = await client.query<{ id: string }>('INSERT INTO quotes (payload) VALUES ($1) RETURNING id', [testPayload])
    await client.query('UPDATE production_orders SET quote_id = $1 WHERE id = $2', [testQuote.rows[0]!.id, record.rows[8]!.id])
    await client.query(`INSERT INTO production_quotes (source_base_token, source_table_id, feishu_record_id, production_order_id, payload)
      VALUES ('kpi-test', 'kpi-test', 'kpi-test', $1, $2)`, [record.rows[9]!.id, testPayload])
    async function event(order: number, action: string, at: string, data = {}) {
      await client.query(`INSERT INTO audit_logs (action, entity_type, entity_id, source, after_value, created_at)
        VALUES ($1, 'production_order', $2, 'web', $3, $4)`, ['production_order.' + action, record.rows[order]!.id, data, at])
    }
    await event(0, 'confirm_cad', beforeMidnight, { cad_result: '可生产' })
    await event(0, 'confirm_supplier', midnight)
    await event(1, 'confirm_cad', feb, { cad_result: '可生产' })
    await event(1, 'confirm_supplier', feb)
    await event(2, 'confirm_cad', midnight, { cad_result: '可生产' })
    await event(2, 'confirm_supplier', midnight)
    await event(3, 'confirm_supplier', feb)
    await event(4, 'confirm_supplier', feb)
    await event(4, 'confirm_cad', feb, { cad_result: '可生产' })
    await event(4, 'return_to_step', mar)
    await event(5, 'confirm_supplier', feb)
    await event(6, 'confirm_supplier', feb)
    await event(7, 'confirm_supplier', feb)
    await event(8, 'confirm_supplier', feb)
    await event(9, 'confirm_supplier', feb)
    const now = new Date('2026-03-10T00:00:00Z')
    const january = await loadProductionKpi(client, '2026-01', now)
    assert.deepEqual(january.totals, { cad: 1, bulk: 0, sample: 0 })
    const february = await loadProductionKpi(client, '2026-02', now)
    assert.deepEqual(february.totals, { cad: 1, bulk: 1, sample: 1 })
    assert.deepEqual(february.groups.map(({ id, counts, sales }) => ({ id, counts, sales: sales.map((person) => person.id) })), [
      { id: 'follower-b', counts: { cad: 1, bulk: 0, sample: 1 }, sales: ['sales-b'] },
      { id: 'follower-a', counts: { cad: 0, bulk: 1, sample: 0 }, sales: ['sales-a'] },
    ])
  } finally {
    await client.query('ROLLBACK').catch(() => undefined)
    await client.end()
  }
})
