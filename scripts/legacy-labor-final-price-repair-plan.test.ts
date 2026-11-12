import assert from 'node:assert/strict'
import test from 'node:test'
import { hasLaterFinalPriceChange, planLegacyFinalPrice } from './legacy-labor-final-price-repair-plan.js'
const source = (value: unknown) => ({ record_id: 'rec-one', fields: { 工费: 99, 确认工费报价快照: JSON.stringify({ 最终价格: value }) } })
const plan = (value: unknown, currentPrice: number | null = 99, history: Parameters<typeof hasLaterFinalPriceChange>[0] = []) => planLegacyFinalPrice({ legacyId: 'rec-one', currentPrice, source: source(value), history })

test('repairs a substituted ordinary fee to empty and is idempotent', () => {
  assert.deepEqual(plan(''), { kind: 'repair', current: 99, target: null })
  assert.equal(plan('', null).kind, 'unchanged')
})
test('uses the confirmed price and preserves explicit zero', () => {
  assert.deepEqual(plan('3.547'), { kind: 'repair', current: 99, target: 3.547 })
  assert.equal(plan('0').target, 0)
  assert.equal(plan(0, 0).kind, 'unchanged')
})
test('later manual price changes including clearing are preserved', () => {
  for (const [before, after] of [['24.00', '294'], ['12', null], [null, '0']]) {
    const history = [{ action: 'labor.fields.save', before_value: { confirmation: { 最终价格: before } }, after_value: { confirmation: { 最终价格: after } } }]
    assert.equal(plan('', 99, history).kind, 'preserve_manual')
  }
})
test('exports, stage changes, product backfills and unchanged price are not price edits', () => {
  const history = [
    { action: 'labor.reader_export', after_value: { recordCount: 1 } },
    { action: 'labor.update_labor', after_value: { status: '报价处理' } },
    { action: 'labor.legacy_product_backfill', after_value: { fields: { SKU: 'S-1' } } },
    { action: 'labor.fields.save', before_value: { confirmation: { 最终价格: '99.00' } }, after_value: { confirmation: { 最终价格: 99 } } },
  ]
  assert.equal(plan('', 99, history).kind, 'repair')
})
test('requires a uniquely matched available source record', () => {
  assert.throws(() => planLegacyFinalPrice({ legacyId: 'rec-one', currentPrice: 99, history: [] }), /source_missing/)
  assert.throws(() => planLegacyFinalPrice({ legacyId: 'rec-two', currentPrice: 99, source: source(12), history: [] }), /source_missing/)
})
test('invalid snapshots remain empty and never use the ordinary fee', () => {
  for (const snapshot of ['broken', '[]', '{}', '{"最终价格":null}']) {
    const input = { legacyId: 'rec-one', currentPrice: 99, source: { record_id: 'rec-one', fields: { 工费: 99, 确认工费报价快照: snapshot } }, history: [] }
    assert.equal(planLegacyFinalPrice(input).target, null)
  }
})
test('rejects negative source price or unusable manual history', () => {
  assert.throws(() => plan(-1), /price_invalid/)
  assert.throws(() => hasLaterFinalPriceChange([{ action: 'labor.fields.save', after_value: { confirmation: { 最终价格: 'unknown' } } }]), /invalid_price_history/)
})
