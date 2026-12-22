import assert from 'node:assert/strict'
import test from 'node:test'
import { bitableLaborSource, bitableLaborUpdateContractSql, canUpdateBitableLaborAsQuoter } from './labor-bitable-update-access.js'
import { bitableLaborUpdateCandidateSql } from './labor-bitable-update.js'

test('historical update source requires the configured multi-dimensional table and exact associated quoter', () => {
  assert.deepEqual(bitableLaborSource({ FEISHU_LABOR_CONTRACT_BASE_TOKEN: ' base ', FEISHU_NEW_QUOTE_TABLE_ID: ' table ' }), ['base', 'table'])
  assert.equal(bitableLaborSource({ FEISHU_LABOR_CONTRACT_BASE_TOKEN: 'base' }), null)

  const query = bitableLaborUpdateContractSql('$1', '$2', '$3')
  assert.match(query, /pq\.source_base_token = \$1 AND pq\.source_table_id = \$2/)
  assert.match(query, /pq\.effective_quoter_union_id = \$3/)
  assert.match(query, /COUNT\(\*\) = 1/)
  assert.match(query, /po\.close_status = '待审核'/)
  assert.match(query, /'已撤回', '已作废'/)
})

test('an independently imported historical labor remains eligible for its assigned quoter', () => {
  const query = bitableLaborUpdateContractSql('$1', '$2', '$3')
  assert.ok(query.includes("pq.source_base_token = 'legacy-labor-import:' || l.legacy_labor_id"))
  assert.ok(query.includes("pq.source_table_id = 'tbl1chaUIR7FwxIA'"))
  assert.ok(query.includes("pq.payload #>> '{source,origin}' = 'legacy_labor_import'"))
  assert.ok(query.includes("pq.payload #>> '{source,legacy_record_id}' = l.legacy_labor_id"))
  assert.ok(query.includes('pq.production_order_id IS NULL'))
  assert.ok(query.includes("NULLIF(BTRIM(pq.production_record_id), '') IS NULL"))
  assert.equal(query.includes("AND NULLIF(BTRIM(l.legacy_labor_id), '') IS NULL"), false)
  assert.ok(query.includes('pq.effective_quoter_union_id = $3'))
  assert.ok(query.includes('HAVING COUNT(*) = 1'))
})

test('update workflow rechecks historical source, approved labor, contract, ownership and closure after locking', () => {
  const query = bitableLaborUpdateCandidateSql('$1', '$2', '$3')
  for (const condition of [
    'pq.source_base_token = $1',
    'pq.source_table_id = $2',
    'pq.effective_quoter_union_id = $3',
    "NOT (COALESCE(pq.payload->>'testRecordOwnerUnionId'",
    "pq.labor_status = '审核通过' AND l.status = '审核通过'",
    "COALESCE(BTRIM(sc.status), '') NOT IN ('已撤回', '已作废')",
    "po.close_status = '待审核'",
    'sc.production_quote_id = pq.id',
    "pq.payload #>> '{source,origin}' = 'local_production_order'",
    'local_po.id = pq.production_order_id',
    'other_pq.id <> pq.id',
    'other_l.id <> l.id',
  ]) assert.ok(query.includes(condition), condition)
  assert.doesNotMatch(query, /source_production_quote_id|payload->>'source'|SKU\s*=/)
})

test('legacy labor action permission is restricted to a real assigned quoter with the specific published policy', async () => {
  const calls: unknown[][] = []
  const pool = { query: async (...args: unknown[]) => {
    calls.push(args)
    return { rows: [{ code: 'quoter', workspace: 'labor' }] }
  } } as never
  const session = { userId: 'user-1', unionId: 'union-1' }
  assert.equal(await canUpdateBitableLaborAsQuoter(pool, session, new Set(['quoter'])), true)
  assert.equal(await canUpdateBitableLaborAsQuoter(pool, session, new Set(['super_admin'])), false)
  assert.equal(await canUpdateBitableLaborAsQuoter(pool, { userId: 'user-1', unionId: '' }, new Set(['quoter'])), false)
  assert.equal(calls.length, 1)
})
