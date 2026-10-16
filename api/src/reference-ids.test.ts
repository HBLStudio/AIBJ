import assert from 'node:assert/strict'
import test from 'node:test'
import {
  assignSystemBusinessId,
  formatReferenceBusinessId,
  nextReferenceAutoNumber,
  referenceCreateRequiredFields,
  serialFromReferenceValue,
} from '../../shared/reference-ids.js'

test('formats Feishu-style reference IDs', () => {
  assert.equal(formatReferenceBusinessId('石头表', 1), 'ST-00001')
  assert.equal(formatReferenceBusinessId('珍珠费表', 12), 'ZZF-0012')
  assert.equal(formatReferenceBusinessId('镶工费表', 8), 'XGF-0008')
  assert.equal(formatReferenceBusinessId('链条表', 3, { 金属材质: 'S925' }), 'LT-S925-0003')
  assert.equal(formatReferenceBusinessId('配件表', 21, { 金属材质: ['18K'] }), 'PJ-18K-0021')
  assert.equal(formatReferenceBusinessId('石头材质形状表', 12), 'XZ-0012')
  assert.equal(formatReferenceBusinessId('上架款K金素链', 1), 'KGSL-0001')
  assert.equal(formatReferenceBusinessId('上架款K金素链', 700), 'KGSL-0700')
  assert.equal(formatReferenceBusinessId('供应商花名册', 1), '1')
  assert.equal(formatReferenceBusinessId('供应商花名册', 12), '12')
})

test('catalog and chain create require identifying fields', () => {
  assert.deepEqual(referenceCreateRequiredFields('石头材质形状表'), ['石头材质', '石头形状'])
  assert.deepEqual(referenceCreateRequiredFields('链条表'), ['金属材质'])
  assert.deepEqual(referenceCreateRequiredFields('石头表'), [])
  assert.deepEqual(referenceCreateRequiredFields('上架款K金素链'), [])
})

test('next auto number uses trailing serial, not embedded material digits', () => {
  assert.equal(serialFromReferenceValue('13423'), 13423)
  assert.equal(serialFromReferenceValue('ST-00001'), 1)
  assert.equal(serialFromReferenceValue('LT-S925-0008'), 8)
  assert.equal(nextReferenceAutoNumber(['ST-00001', 'ST-00009', 12]), 13)
  assert.equal(nextReferenceAutoNumber(['LT-S925-0001', 'LT-S925-0004']), 5)
})

test('assignSystemBusinessId fills empty ID columns from auto number and material', () => {
  const plate = assignSystemBusinessId('版费表', { 自动编号: 17, 款式: '发夹' })
  assert.equal(plate.assigned, true)
  assert.equal(plate.businessId, 'BF-0017')
  assert.equal(plate.fields.版费ID, 'BF-0017')

  const existing = assignSystemBusinessId('版费表', { 版费ID: 'BF-0001', 自动编号: 1 })
  assert.equal(existing.assigned, false)
  assert.equal(existing.businessId, 'BF-0001')

  const accessory = assignSystemBusinessId('配件表', { 自动编号: 1937, 金属材质: 'S925' })
  assert.equal(accessory.assigned, true)
  assert.equal(accessory.businessId, 'PJ-S925-1937')

  const missingMaterial = assignSystemBusinessId('配件表', { 自动编号: 1938 })
  assert.equal(missingMaterial.assigned, false)
  assert.equal(missingMaterial.businessId, '')
})
