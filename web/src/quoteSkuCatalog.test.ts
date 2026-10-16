import assert from 'node:assert/strict'
import test from 'node:test'
import { canPickKGoldPlainChainCatalog, catalogMaterialFromPickerRecord, isKGoldPlainChainPickerEligible, kGoldPlainChainSnapshotFromPickerRecord } from './quoteSkuCatalog'

const record = {
  businessId: 'KGSL-0001',
  fields: [
    { label: 'SKU', value: 'FC01-G-0.7-16' },
    { label: '确认工费', value: '30' },
    { label: '电镀费', value: '' },
    { label: '预估金重', value: '0.5' },
    { label: '损耗', value: '1.03' },
    { label: '补口费/克', value: '5.4' },
    { label: '材质', value: '14K' },
  ],
  images: [],
}

test('builds a catalog snapshot from a picker row', () => {
  assert.deepEqual(kGoldPlainChainSnapshotFromPickerRecord(record), {
    businessId: 'KGSL-0001',
    sku: 'FC01-G-0.7-16',
    确认工费: 30,
    电镀费: 0,
    预估金重: 0.5,
    损耗: 1.03,
    补口费每克: 5.4,
  })
})

test('reads catalog material from the picker row', () => {
  assert.equal(catalogMaterialFromPickerRecord(record), '14K')
  assert.equal(catalogMaterialFromPickerRecord({ ...record, fields: [{ label: '材质', value: '14K金' }] }), '14K')
  assert.equal(catalogMaterialFromPickerRecord({ ...record, fields: [] }), '')
})

test('shows the catalog picker only for gold 素链 when the quoter can edit', () => {
  assert.equal(isKGoldPlainChainPickerEligible('18K', '素链-项链'), true)
  assert.equal(isKGoldPlainChainPickerEligible('14K', '素链-手链'), true)
  assert.equal(isKGoldPlainChainPickerEligible('S925', '素链-项链'), false)
  assert.equal(isKGoldPlainChainPickerEligible('18K', '耳钉'), false)
  assert.equal(canPickKGoldPlainChainCatalog(true, false, '18K', '素链-项链'), true)
  assert.equal(canPickKGoldPlainChainCatalog(true, true, '18K', '素链-项链'), false)
  assert.equal(canPickKGoldPlainChainCatalog(false, false, '18K', '素链-项链'), false)
  assert.equal(canPickKGoldPlainChainCatalog(true, false, 'S925', '耳钉'), false)
})

test('rejects picker rows that have no SKU', () => {
  assert.equal(kGoldPlainChainSnapshotFromPickerRecord({
    businessId: 'KGSL-0001',
    fields: [{ label: '确认工费', value: '30' }],
    images: [],
  }), null)
})
