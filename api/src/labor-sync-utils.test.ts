import assert from 'node:assert/strict'
import test from 'node:test'
import { laborCanSync, laborSyncCandidateExpressions, laborSyncCandidateFromSql, laborSyncCandidateSearchSql, laborSyncCastingWeight, laborSyncDetailRows, laborSyncPairError, laborSyncSourceRows } from './labor-sync-utils.js'

test('labor sync is for quoters on 报价处理/退回报价, not boss review', () => {
  assert.equal(laborCanSync(['quoter'], '报价处理'), true)
  assert.equal(laborCanSync(['quoter'], '退回报价'), true)
  assert.equal(laborCanSync(['super_admin'], '报价处理'), true)
  assert.equal(laborCanSync(['quoter'], '老板审核'), false)
  assert.equal(laborCanSync(['super_admin'], '老板审核'), false)
  assert.equal(laborCanSync(['boss'], '报价处理'), false)
  assert.equal(laborCanSync(['boss'], '老板审核'), false)
  assert.equal(laborCanSync(['labor_fee_reader'], '报价处理'), false)
})

test('labor sync candidates search labor records by record id and sku', () => {
  assert.match(laborSyncCandidateFromSql, /labor_fee_confirmations l/)
  assert.match(laborSyncCandidateExpressions['记录 ID'], /pq\.feishu_record_id/)
  assert.match(laborSyncCandidateExpressions['记录 ID'], /l\.id::text/)
  assert.match(laborSyncCandidateExpressions.客户, /SKU/)
  assert.match(laborSyncCandidateSearchSql, /pq\.feishu_record_id/)
  assert.match(laborSyncCandidateSearchSql, /SKU/)
  assert.match(laborSyncCandidateExpressions.产品描述, /产品描述/)
  assert.match(laborSyncCandidateExpressions.产品描述, /related_quote\.payload/)
  assert.doesNotMatch(laborSyncCandidateSearchSql, /FROM quotes q WHERE/)
})

test('labor sync requires the same non-empty material and style', () => {
  assert.equal(laborSyncPairError('S925', '吊坠', 'S925', '吊坠'), null)
  assert.equal(laborSyncPairError('18K', '戒指', '18K', '戒指'), null)
  assert.equal(laborSyncPairError('不锈钢', '套链（链条+吊坠）', '不锈钢', '套链（链条+吊坠）'), null)
  assert.equal(laborSyncPairError('S925', '吊坠', '铜', '吊坠'), 'labor_sync_material_style_mismatch')
  assert.equal(laborSyncPairError('S925', '吊坠', 'S925', '戒指'), 'labor_sync_material_style_mismatch')
  assert.equal(laborSyncPairError('', '吊坠', 'S925', '吊坠'), 'labor_sync_material_style_mismatch')
  assert.equal(laborSyncPairError('S925', '', 'S925', '吊坠'), 'labor_sync_material_style_mismatch')
  assert.equal(laborSyncPairError('S925', '吊坠', 'S925', ''), 'labor_sync_material_style_mismatch')
})

test('labor sync copies casting weight only when a numeric value exists', () => {
  assert.equal(laborSyncCastingWeight({ 倒模重量: '9.2g' }), '9.2')
  assert.equal(laborSyncCastingWeight({ 倒模重量: '8.5' }), '8.5')
  assert.equal(laborSyncCastingWeight({ 识别结果: JSON.stringify({ 倒模重量: '5.56g' }) }), '5.56')
  assert.equal(laborSyncCastingWeight({ 倒模重量: '9.2', 识别结果: JSON.stringify({ 倒模重量: '1' }) }), '9.2')
  assert.equal(laborSyncCastingWeight({ 倒模重量: '待确认' }), null)
  assert.equal(laborSyncCastingWeight({}), null)
})

test('labor sync replaces all matching detail rows including chains and casting fee', () => {
  const sourceRows = [
    { id: 's-chain', groupKey: '链条明细', sourceType: 'custom', unitPrice: '9' },
    { id: 's-part', groupKey: '配件明细', sourceType: 'custom', unitPrice: '8' },
    { id: 's-cast', groupKey: '倒模费', sourceType: 'custom', unitPrice: '99' },
    { id: 's-stone', groupKey: '石头明细', sourceType: 'custom', unitPrice: '7' },
    { id: 's-blank', groupKey: '胚底费', sourceType: 'custom', unitPrice: '11', referenceSnapshot: { fields: { 金属材质: '18K' } } },
  ]
  const copied = laborSyncDetailRows(sourceRows, 'S925', '套链（链条+吊坠）')
  assert.deepEqual(copied.map((row) => row.id), ['s-chain', 's-part', 's-cast', 's-stone'])
})

test('labor sync falls back to calculation snapshot rows when the source has no detail set', () => {
  const snapshotRows = [{ id: 'calc-stone', groupKey: '石头明细', sourceType: 'custom', unitPrice: '3' }]
  const fromSnapshot = laborSyncSourceRows({
    initialized: false,
    rows: [],
    calculation: { inputs: { rows: snapshotRows } },
  }, 'S925', '吊坠')
  assert.deepEqual(fromSnapshot.map((row) => row.id), ['calc-stone'])

  const fromStored = laborSyncSourceRows({
    initialized: true,
    rows: [{ id: 'stored-stone', groupKey: '石头明细', sourceType: 'custom', unitPrice: '4' }],
    calculation: { inputs: { rows: snapshotRows } },
  }, 'S925', '吊坠')
  assert.deepEqual(fromStored.map((row) => row.id), ['stored-stone'])

  const empty = laborSyncSourceRows({ initialized: false, rows: [] }, 'S925', '吊坠')
  assert.deepEqual(empty, [])
})
