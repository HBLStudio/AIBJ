import assert from 'node:assert/strict'
import test from 'node:test'
import { laborAutoSaveFieldsDirty, quoteAutoSaveKey, quoteProductSaveReloadsPricing, shouldScheduleDetailAutoSave, shouldScheduleQuoteAutoSave } from './quoteAutoSave'

const draft = {
  material: '18K',
  style: '戒指',
  specification: '美码3',
  qualityRequirement: '高品质',
  castingWeight: '2.9',
  customer: 'Caitlin',
  sku: '',
  description: '材质：18K黄',
}

test('auto-save only schedules when enabled, dirty, idle, and not a sync draft or empty description', () => {
  const ready = { enabled: true, canSave: true, saving: false, hasSyncDraft: false, emptyDescription: false }
  assert.equal(shouldScheduleQuoteAutoSave(ready), true)
  assert.equal(shouldScheduleQuoteAutoSave({ ...ready, enabled: false }), false)
  assert.equal(shouldScheduleQuoteAutoSave({ ...ready, canSave: false }), false)
  assert.equal(shouldScheduleQuoteAutoSave({ ...ready, saving: true }), false)
  assert.equal(shouldScheduleQuoteAutoSave({ ...ready, hasSyncDraft: true }), false)
  assert.equal(shouldScheduleQuoteAutoSave({ ...ready, emptyDescription: true }), false)
})

test('auto-save key changes when product fields or nested dirty tokens change', () => {
  const base = {
    productDraft: draft,
    catalogBusinessId: null as string | null,
    detailCanSave: false,
    detailChangeSeq: 0,
    pricingCanSave: false,
    pricingChangeSeq: 0,
  }
  const original = quoteAutoSaveKey(base)
  assert.notEqual(quoteAutoSaveKey({ ...base, productDraft: { ...draft, customer: '新客户' } }), original)
  assert.notEqual(quoteAutoSaveKey({ ...base, catalogBusinessId: 'KGSL-0087' }), original)
  assert.equal(quoteAutoSaveKey({ ...base, detailCanSave: false, detailChangeSeq: 9 }), original)
  assert.notEqual(quoteAutoSaveKey({ ...base, detailCanSave: true, detailChangeSeq: 1 }), original)
  assert.notEqual(
    quoteAutoSaveKey({ ...base, detailCanSave: true, detailChangeSeq: 1 }),
    quoteAutoSaveKey({ ...base, detailCanSave: true, detailChangeSeq: 2 }),
  )
})

test('labor auto-save ignores derived semi-finished weight and auto silver price', () => {
  const fields = ['工费', '银价', '半成品重量', '最终价格', 'SKU'] as const
  const original = { 工费: '10', 银价: '', 半成品重量: '', 最终价格: '', SKU: 'OLD-SKU' }
  assert.equal(laborAutoSaveFieldsDirty({ ...original, 银价: '16', 银价来源: 'auto' }, original, fields), false)
  assert.equal(laborAutoSaveFieldsDirty({ ...original, 半成品重量: '1.2' }, original, fields), false)
  assert.equal(laborAutoSaveFieldsDirty({ ...original, SKU: '  OLD-SKU  ' }, original, fields), false)
  assert.equal(laborAutoSaveFieldsDirty({ ...original, 银价: '16.5', 银价来源: 'manual' }, original, fields), true)
  assert.equal(laborAutoSaveFieldsDirty({ ...original, 最终价格: '3100' }, original, fields), true)
  assert.equal(laborAutoSaveFieldsDirty({ ...original, SKU: 'NEW-SKU' }, original, fields), true)
})

test('product field save only reloads pricing when material, style or catalog changes', () => {
  assert.equal(quoteProductSaveReloadsPricing({ castingWeight: '2.4' }), false)
  assert.equal(quoteProductSaveReloadsPricing({ customer: 'SI', sku: '123' }), false)
  assert.equal(quoteProductSaveReloadsPricing({ material: '18K' }), true)
  assert.equal(quoteProductSaveReloadsPricing({ style: '耳圈' }), true)
  assert.equal(quoteProductSaveReloadsPricing({ kGoldPlainChainBusinessId: 'KGSL-1' }), true)
})

test('detail auto-save gate matches the quote wrapper', () => {
  const ready = { enabled: true, canSave: true, saving: false, hasSyncDraft: false }
  assert.equal(shouldScheduleDetailAutoSave(ready), true)
  assert.equal(shouldScheduleDetailAutoSave({ ...ready, blocked: true }), false)
})
