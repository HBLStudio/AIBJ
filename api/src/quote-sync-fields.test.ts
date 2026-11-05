import assert from 'node:assert/strict'
import test from 'node:test'
import { quoteSyncCastingWeight, quoteSyncFields } from './quote-sync-fields.js'
import { quoteSyncDraftPreview } from './quote-sync-preview.js'

test('sync uses current source casting weight including zero, then recognition fallback', () => {
  assert.equal(quoteSyncCastingWeight({ 倒模重量: '8.5g', 识别结果: '{"倒模重量":"2g"}' }), '8.5')
  assert.equal(quoteSyncCastingWeight({ 倒模重量: 0, 识别结果: '{"倒模重量":"2g"}' }), '0')
  assert.equal(quoteSyncCastingWeight({ 识别结果: '{"倒模重量":"2g"}' }), '2')
  for (const value of ['', '-3', 'NaN', 'abc4', '1.2.3']) assert.equal(quoteSyncCastingWeight({ 倒模重量: value }), null)
})

test('sync updates the current weight and preserves target recognition', () => {
  const target = { 倒模重量: '1', 银价: '15', 客户名称: '目标', 识别结果: '{"倒模重量":"1g","规格":"目标规格"}' }
  const fields = quoteSyncFields(target, { 倒模重量: '8.5', 银价: '99', 客户名称: '来源' })
  assert.equal(fields.倒模重量, '8.5')
  assert.equal(fields.银价, '15')
  assert.equal(fields.客户名称, '目标')
  assert.deepEqual(JSON.parse(String(fields.识别结果)), { 倒模重量: '1g', 规格: '目标规格' })
  assert.deepEqual(quoteSyncFields(target, {}), target)
  assert.equal(quoteSyncFields(target, { 倒模重量: '', 识别结果: '{"倒模重量":"8"}' }).倒模重量, '')
  assert.equal(quoteSyncFields(target, { 倒模重量: null, 识别结果: '{"倒模重量":"8"}' }).倒模重量, '')
  assert.equal(target.倒模重量, '1')
})

test('sync preserves malformed target recognition while updating current weight', () => {
  const fields = quoteSyncFields({ 识别结果: '{broken', 银价: '15' }, { 倒模重量: '8.5' })
  assert.equal(fields.倒模重量, '8.5')
  assert.equal(fields.识别结果, '{broken')
  assert.equal(fields.银价, '15')
})

test('draft preview includes source casting weight and exact source casting fee', () => {
  const preview = quoteSyncDraftPreview({
    draftId: 'draft', source: { id: 'source', updated_at: '2026-10-23' },
    sourceFields: { 材质: 'S925', 款式: '吊坠', 倒模重量: '8.5' },
    targetFields: { 客户名称: '目标', 倒模重量: '1', 银价: '15' },
    sourceRows: [{ id: 'source-fee', groupKey: '倒模费', sourceType: 'custom', unitPrice: '0.4', quantity: '8.5', subtotal: '12', note: '手工费用' }],
    targetRows: [{ id: 'target-fee', groupKey: '倒模费', sourceType: 'custom', subtotal: '1' }],
    material: 'S925', style: '吊坠', scope: { hasSalesRole: false, hasQuoterRole: true, isSuperAdmin: false },
  })
  assert.equal(preview.product.castingWeight, '8.5')
  assert.equal(preview.product.customer, '目标')
  assert.equal(preview.pricing.silverPrice, '15')
  assert.equal((preview.rows[0] as { subtotal: string }).subtotal, '12')
})
