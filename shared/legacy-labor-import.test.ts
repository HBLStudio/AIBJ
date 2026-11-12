import assert from 'node:assert/strict'
import test from 'node:test'
import { formatLegacyLaborComment, legacyLaborProductPatch, mapLegacyContractStatus, mapLegacyLabor, mapLegacyLaborStatus, parseLegacyLaborRecord } from './legacy-labor-import.js'

test('maps non-archived legacy labor into editable local fields and final values', () => {
  const record = parseLegacyLaborRecord({
    record_id: 'rec-labor-1',
    fields: {
      状态: '已确认', 报价ID: 'rec-quote-1', 报价员: [{ name: '报价员甲' }], 供应商: '供应商', 工费类型: '原始工费',
      工费: 12, 给供应商的版费: 30, 报价信息: '银价：15\n预估成本：12', 创建日期: 1760000000000,
      供应商合同状态: '已下发',
      确认工费报价快照: JSON.stringify({ 最终价格: '13.5', 最终版费: '40' }),
    },
  })
  assert.ok(record)
  const mapped = mapLegacyLabor(record!)
  assert.equal(mapped.status, '审核通过')
  assert.equal(mapped.contractStatus, '已下发')
  assert.equal(mapped.oldQuoteId, 'rec-quote-1')
  assert.equal(mapped.finalPrice, 13.5)
  assert.equal(mapped.finalPlateFee, 40)
  assert.equal(mapped.fields.工费, null)
  assert.equal(mapped.fields.给供应商的版费, null)
  assert.equal(mapped.fields.关联报价ID, 'rec-quote-1')
  assert.equal(formatLegacyLaborComment(mapped.quoteInfo), '【旧报价明细】\n银价：15\n预估成本：12')
})

test('maps legacy statuses and ignores malformed records', () => {
  assert.equal(mapLegacyLaborStatus('未处理'), '报价处理')
  assert.equal(mapLegacyLaborStatus('退回跟单'), '退回跟单')
  assert.equal(mapLegacyLaborStatus('未知'), '报价处理')
  assert.equal(parseLegacyLaborRecord({ record_id: 'x', fields: null }), null)
})

test('maps only recognized legacy contract statuses and defaults missing values safely', () => {
  assert.equal(mapLegacyContractStatus('已变更'), '已变更')
  assert.equal(mapLegacyContractStatus('已撤回'), '已撤回')
  assert.equal(mapLegacyContractStatus('未知状态'), '未下发')
  assert.equal(mapLegacyContractStatus(null), '未下发')
})

test('does not substitute supplier plate fee when legacy final plate fee is missing', () => {
  const mapped = mapLegacyLabor({ recordId: 'rec-missing-final-plate', fields: {
    版费: 250,
    给供应商的版费: 180,
    确认工费报价快照: JSON.stringify({ 最终价格: 18 }),
  } })
  assert.equal(mapped.finalPlateFee, null)
})

for (const [name, snapshot] of Object.entries({
  missing: undefined,
  empty: '',
  malformed: 'invalid-json',
  array: '[]',
  nullSnapshot: 'null',
  missingPrice: '{}',
  clearedPrice: '{"最终价格":null}',
  emptyPrice: '{"最终价格":""}',
  whitespacePrice: '{"最终价格":"   "}',
  invalidPrice: '{"最终价格":"未确认"}',
})) {
  test(`legacy final price stays empty without a valid confirmed price: ${name}`, () => {
    const mapped = mapLegacyLabor({ recordId: `rec-${name}`, fields: {
      工费: 99, 采购成本: 71.136, 销售价格: 121, 确认工费报价快照: snapshot,
    } })
    assert.equal(mapped.finalPrice, null)
    assert.equal(mapped.fields.工费, null)
  })
}

for (const value of [0, '0', '0.000', '62.320']) {
  test(`legacy final price keeps the confirmed value including zero: ${JSON.stringify(value)}`, () => {
    const mapped = mapLegacyLabor({ recordId: 'rec-confirmed-price', fields: {
      工费: 99, 确认工费报价快照: JSON.stringify({ 最终价格: value }),
    } })
    assert.equal(mapped.finalPrice, Number(value))
  })
}

test('imports product SKU and historical material/style without importing pricing rows', () => {
  const mapped = mapLegacyLabor({ recordId: 'rec-product', fields: {
    'SKU（跟单填写）': [{ text: 'SKU-' }, { text: '123' }],
    确认工费报价快照: JSON.stringify({ 金属材质: 'S925银', 款式: '耳钉', 最终价格: 12, 配件明细: [{ 配件SKU: 'WRONG-SKU' }] }),
  } })
  assert.equal(mapped.fields.SKU, 'SKU-123')
  assert.equal(mapped.fields.材质, 'S925银')
  assert.equal(mapped.fields.款式, '耳钉')
  assert.equal(mapped.finalPrice, 12)
  assert.equal(mapped.fields.确认工费报价快照, undefined)
  assert.equal(mapped.fields.工费, null)
})

test('keeps explicit product fields and leaves unavailable or malformed snapshot fields empty', () => {
  const mapped = mapLegacyLabor({ recordId: 'rec-product', fields: {
    SKU: 'MANUAL', 材质: '14K', 款式: '戒指', 'SKU（跟单填写）': [{ text: 'OTHER' }],
    确认工费报价快照: JSON.stringify({ 金属材质: '铜', 款式: '耳钉' }),
  } })
  assert.equal(mapped.fields.SKU, 'MANUAL')
  assert.equal(mapped.fields.材质, '14K')
  assert.equal(mapped.fields.款式, '戒指')
  for (const snapshot of ['invalid-json', '[]', 'null', '{"配件明细":[{"配件SKU":"WRONG"}],"主体材质":"铜"}']) {
    const missing = mapLegacyLabor({ recordId: 'rec-missing', fields: { 确认工费报价快照: snapshot } })
    assert.deepEqual(legacyLaborProductPatch({}, missing.fields), {})
  }
})

test('product backfill only fills empty fields and is idempotent', () => {
  const source = { SKU: 'SKU-1', 材质: 'S925', 款式: '耳钉', 工费: 999 }
  const current = { SKU: ' MANUAL ', 材质: null, 款式: [{ text: '' }], 工费: 12 }
  const patch = legacyLaborProductPatch(current, source)
  assert.deepEqual(patch, { 材质: 'S925', 款式: '耳钉' })
  assert.deepEqual(legacyLaborProductPatch({ ...current, ...patch }, source), {})
  assert.equal(current.SKU, ' MANUAL ')
  assert.equal(current.工费, 12)
})
