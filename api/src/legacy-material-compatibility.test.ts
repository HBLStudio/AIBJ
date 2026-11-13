import assert from 'node:assert/strict'
import test from 'node:test'
import { hasCastingFee, hasCastingWeight } from '../../shared/casting-rules.js'
import { chainMaterialsForQuote, detailRowMatchesMaterialStyle } from '../../shared/detail-row-match.js'
import { allowedDetailGroups } from '../../shared/detail-rules.js'
import { calculateQuoteCost, getGoldValueRule, isGoldMaterial, isSilverMaterial } from '../../shared/quote-calculation.js'
import { REFERENCE_COMPONENTS, referenceColumnOrderFor, referenceDisplayFieldsFor } from '../../shared/reference-config.js'
import { quoteSyncMaterialGroup } from '../../shared/quote-sync.js'
import { laborWorkingMaterialStyle } from './labor-material.js'
import { referenceMaterialFilter } from './quote-reference-filters.js'
import { getKGoldPlainChainFineness } from '../../shared/k-gold-plain-chain.js'
import { contractExportUsesProductPackagingImages } from './contract-export-creation-images.js'

test('stored stainless names reuse stainless labor rules and the silver catalog', () => {
  for (const material of ['不锈钢304', '304不锈钢', 'SUS304不锈钢']) {
    assert.equal(laborWorkingMaterialStyle({ payloadFields: { 材质: material } }).material, '不锈钢')
    assert.deepEqual(chainMaterialsForQuote(material), ['S925'])
    assert.equal(hasCastingWeight(material, '戒指'), false)
    assert.equal(hasCastingFee(material, '戒指'), false)
    assert.deepEqual(allowedDetailGroups('戒指', material), allowedDetailGroups('戒指', '不锈钢'))
  }
})

test('legacy silver and gold names retain the same metal value and breakdown', () => {
  assert.equal(isSilverMaterial('S925银'), true)
  for (const material of ['9K', '10K', '14K', '18K', '24K', 'PT950', 'PT900']) {
    assert.equal(isGoldMaterial(material + '金'), true)
    assert.deepEqual(getGoldValueRule(material + '金'), getGoldValueRule(material))
  }
  const fields = { 款式: '套链（链条+吊坠）', 倒模重量: '2.5', 半成品重量: '1', 银价: '14', 足金金价: '800' }
  const rows = [{ groupKey: '倒模费', unitPrice: '1', quantity: '2.5' }, { groupKey: '链条明细', unitPrice: '2', quantity: '3' }]
  for (const material of ['S925', '14K']) {
    assert.deepEqual(calculateQuoteCost(material + (material === 'S925' ? '银' : '金'), fields, rows).breakdown, calculateQuoteCost(material, fields, rows).breakdown)
  }
})

test('legacy gold names never introduce casting labor or unrelated fee groups', () => {
  assert.equal(hasCastingFee('14K金', '套链（链条+吊坠）'), false)
  assert.equal(hasCastingWeight('14K金', '素链-项链'), true)
  assert.deepEqual(allowedDetailGroups('套链（链条+吊坠）', '14K金'), allowedDetailGroups('套链（链条+吊坠）', '14K'))
})

test('gold fee candidates and exact blank-setting fees normalize the material first', () => {
  for (const group of ['镶工费', '其他费']) {
    assert.deepEqual(referenceMaterialFilter(REFERENCE_COMPONENTS[group]!, '14K金', 2).values, [['金']])
  }
  assert.deepEqual(referenceMaterialFilter(REFERENCE_COMPONENTS.胚底费!, '14K金', 2).values, [['14K']])
})

test('legacy gold chain tables use gold columns and gold unit fees', () => {
  assert.deepEqual(referenceDisplayFieldsFor('链条明细', '14K金'), referenceDisplayFieldsFor('链条明细', '14K'))
  assert.deepEqual(referenceColumnOrderFor('链条明细', '14K金'), referenceColumnOrderFor('链条明细', '14K'))
})

test('saved fee snapshots and sync eligibility use canonical material groups', () => {
  const row = { groupKey: '其他费', referenceCategory: '其他费表', referenceSnapshot: { fields: { 金属材质: '金' } } }
  assert.equal(detailRowMatchesMaterialStyle(row, '14K金', '套链（链条+吊坠）'), true)
  assert.equal(quoteSyncMaterialGroup('S925银'), 'base')
  assert.equal(quoteSyncMaterialGroup('14K金'), 'k-gold')
  assert.equal(quoteSyncMaterialGroup('304不锈钢'), 'base')
  assert.equal(quoteSyncMaterialGroup('未知材质'), null)
})

test('catalog fineness and contract creation images keep legacy material behavior', () => {
  assert.equal(getKGoldPlainChainFineness('14K金'), getKGoldPlainChainFineness('14K'))
  assert.equal(getKGoldPlainChainFineness('toString'), null)
  for (const material of ['不锈钢304', '304不锈钢', 'SUS304不锈钢']) {
    assert.equal(contractExportUsesProductPackagingImages(material, true), true)
    assert.equal(contractExportUsesProductPackagingImages(material, false), false)
  }
})
