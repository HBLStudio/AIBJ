import assert from 'node:assert/strict'
import test from 'node:test'
import { TEST_RECORD_OWNER_UNION_ID as owner } from '../shared/test-records.js'
import { buildTestRecordMaintenancePlan } from './test-record-maintenance-plan.js'

test('maintenance marks actual participants and linked business records, never importers or unrelated records', () => {
  const inventory = {
    quotes: [
      { id: 'q1', payload: { fields: { 业务员: [{ id: owner }] } } },
      { id: 'real', owner_id: owner, payload: { importer: owner } },
    ],
    production_orders: [
      { id: 'p1', quote_id: 'q1', payload: {} },
      { id: 'p2', payload: {} },
      { id: 'p3', quote_id: 'real', payload: {} },
    ],
    production_quotes: [
      { id: 'l1', production_order_id: 'p1', payload: {} },
      { id: 'l2', production_order_id: 'p2', backup_quoter_union_id: owner, payload: {} },
      { id: 'l3', source_production_quote_id: 'l1', payload: {} },
      { id: 'real-labor', production_order_id: 'p3', payload: {} },
    ],
  }
  const plan = buildTestRecordMaintenancePlan(inventory)
  assert.deepEqual(plan.quotes, ['q1'])
  assert.deepEqual(plan.production_orders, ['p1', 'p2'])
  assert.deepEqual(plan.production_quotes, ['l1', 'l2', 'l3'])
})

test('existing marks stay marked, exact links preserve scope and cyclic historical references terminate', () => {
  const plan = buildTestRecordMaintenancePlan({
    quotes: [{ id: 'q1', feishu_record_id: 'rec-exact', payload: { testRecordOwnerUnionId: owner } }],
    production_orders: [
      { id: 'p1', feishu_record_id: 'prod-exact', source_production_order_id: 'p2', payload: {} },
      { id: 'p2', source_production_order_id: 'p1', payload: {} },
    ],
    production_quotes: [
      { id: 'l1', production_record_id: 'prod-exact', payload: { fields: { 关联报价ID: [{ text: 'rec-exact' }] } } },
      { id: 'wrong', production_record_id: 'other', payload: { fields: { SKU: 'rec-exact', 关联报价ID: 'missing' } } },
    ],
  })
  assert.deepEqual(plan.quotes, ['q1'])
  assert.deepEqual(plan.production_orders, ['p1', 'p2'])
  assert.deepEqual(plan.production_quotes, ['l1'])
})

test('empty external identifiers never relate an unlinked business record to test data', () => {
  const plan = buildTestRecordMaintenancePlan({
    quotes: [{ id: 'test-q', feishu_record_id: '', payload: { testRecordOwnerUnionId: owner } }],
    production_orders: [{ id: 'test-p', feishu_record_id: '', salesperson_union_id: owner, payload: {} }],
    production_quotes: [
      { id: 'unrelated-empty', production_record_id: '', payload: { fields: {} } },
      { id: 'unrelated-missing', payload: {} },
    ],
  })
  assert.deepEqual(plan.production_quotes, [])
})
