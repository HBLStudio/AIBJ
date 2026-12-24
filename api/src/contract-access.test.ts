import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyContractVisibility,
  CONTRACT_EXPORTABLE_STATUSES,
  CONTRACT_ISSUE_STATUSES,
  contractCanExport,
  effectiveContractStatus,
  loadVisibleContractRow,
  loadVisibleContractRows,
  resolveContractRowsByRequestIds,
} from './contract-access.js'
import type { LaborQueryRow } from './labor-workspace-access.js'

function row(id: string, extras?: Partial<LaborQueryRow>): LaborQueryRow {
  return {
    id,
    production_quote_id: `pq-${id}`,
    feishu_record_id: `rec-${id}`,
    ...extras,
  } as LaborQueryRow
}

test('purchasers can only access their own assigned test contracts', () => {
  const purchaser: Array<string | number | string[]> = []
  const purchaserConditions: string[] = []
  applyContractVisibility(purchaserConditions, purchaser, new Set(['purchaser']), 'on-buy')
  assert.deepEqual(purchaser, ['on-buy', ['广州番禺玉锦福', '向先生'], '黄亚晓'])
  assert.match(purchaserConditions.join(' '), /purchaser_union_id/)
  assert.match(purchaserConditions.join(' '), /supplier_name/)
  // Supplier-specific access must never expose unassigned contracts.
  assert.match(purchaserConditions.join(' '), /NOT \(NULLIF\(BTRIM\(pq.purchaser_union_id\), ''\) IS NULL\)/)

  const adminConditions: string[] = []
  const adminValues: Array<string | number | string[]> = []
  applyContractVisibility(adminConditions, adminValues, new Set(['super_admin']), 'on-admin')
  assert.equal(adminConditions.length, 1)
  assert.match(adminConditions[0]!, /testRecordOwnerUnionId/)
  assert.doesNotMatch(adminConditions[0]!, /srmPurchaserTrainingBatch/)
  assert.deepEqual(adminValues, [])
})

test('order follower visibility is limited to contracts of their own production orders', () => {
  const values: Array<string | number | string[]> = []
  const conditions: string[] = []
  applyContractVisibility(conditions, values, new Set(['order_follower']), 'on-follower')
  assert.deepEqual(values, ['on-follower'])
  const sql = conditions.join(' ')
  assert.match(sql, /owned_po\.handler_union_id/)
  assert.match(sql, /owned_po\.payload->>'handlerId'/)
  assert.match(sql, /owned_po\.id = pq\.production_order_id/)
  assert.match(sql, /owned_po\.feishu_record_id = pq\.production_record_id/)
  assert.match(sql, /NOT \(NULLIF\(BTRIM\(pq\.purchaser_union_id\)/)
  assert.match(sql, /testRecordOwnerUnionId/)
})

test('purchaser and order follower scopes are combined with OR', () => {
  const values: Array<string | number | string[]> = []
  const conditions: string[] = []
  applyContractVisibility(conditions, values, new Set(['purchaser', 'order_follower']), 'on-buy')
  const sql = conditions.join(' ')
  assert.match(sql, /pq\.purchaser_union_id = \$1/)
  assert.match(sql, /OR EXISTS \(/)
  assert.match(sql, /owned_po\.handler_union_id/)
  assert.match(sql, /\) = \$1/)
  assert.match(sql, /owned_po\.feishu_record_id = pq\.production_record_id/)
  assert.deepEqual(values, ['on-buy', ['广州番禺玉锦福', '向先生'], '黄亚晓'])
})

test('unresolved selected ids fail closed without leaking existence', () => {
  const rows = [row('a'), row('b')]
  assert.equal(resolveContractRowsByRequestIds(rows, ['a', 'missing']), null)
  assert.deepEqual(resolveContractRowsByRequestIds(rows, ['rec-b', 'a'])?.map((item) => item.id), ['b', 'a'])
  assert.deepEqual(resolveContractRowsByRequestIds(rows, ['a', 'a'])?.map((item) => item.id), ['a'])
})

test('detail, history, file download and export loaders exclude unassigned contracts for purchasers', async () => {
  for (const role of ['purchaser', 'super_admin'] as const) {
    const queries: string[] = []
    const pool = { query: async (sql: string) => { queries.push(sql); return { rows: [] } } } as never
    assert.equal(await loadVisibleContractRow(pool, 'unassigned', new Set([role]), 'on-buy'), null)
    assert.deepEqual(await loadVisibleContractRows(pool, ['unassigned'], new Set([role]), 'on-buy'), [])
    assert.equal(queries.length, 2)
    for (const sql of queries) {
      if (role === 'purchaser') assert.match(sql, /NOT \(NULLIF\(BTRIM\(pq.purchaser_union_id\), ''\) IS NULL\)/)
      else assert.doesNotMatch(sql, /NULLIF\(BTRIM\(pq.purchaser_union_id/)
    }
  }
})

test('exportable statuses include already issued contracts; issue statuses do not', () => {
  assert.equal(CONTRACT_EXPORTABLE_STATUSES.has('未下发'), true)
  assert.equal(CONTRACT_EXPORTABLE_STATUSES.has('已下发'), true)
  assert.equal(CONTRACT_EXPORTABLE_STATUSES.has('已变更'), true)
  assert.equal(CONTRACT_EXPORTABLE_STATUSES.has('已撤回'), false)
  assert.equal(CONTRACT_ISSUE_STATUSES.has('已下发'), false)
  assert.equal(CONTRACT_ISSUE_STATUSES.has('已撤回'), false)
  assert.equal(contractCanExport(new Set(['purchaser'])), true)
  assert.equal(contractCanExport(new Set(['quoter'])), false)
  assert.equal(effectiveContractStatus(null), '未下发')
  assert.equal(effectiveContractStatus(''), '未下发')
  assert.equal(effectiveContractStatus(' 已下发 '), '已下发')
})
