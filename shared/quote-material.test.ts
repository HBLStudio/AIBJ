import assert from 'node:assert/strict'
import test from 'node:test'
import { getGoldValueRule, isGoldMaterial, isSilverMaterial } from './quote-material.js'
import { MATERIAL_OPTIONS, normalizeMaterial, normalizeStoredMaterial } from './quote-product-options.js'

test('stored material normalization preserves canonical options and existing input validation', () => {
  for (const material of MATERIAL_OPTIONS) assert.equal(normalizeStoredMaterial(material), material)
  assert.equal(normalizeStoredMaterial('S925银'), 'S925')
  assert.equal(normalizeStoredMaterial(' 14K金 '), '14K')
  for (const material of ['不锈钢304', '304不锈钢', 'SUS304不锈钢', ' sus304 不锈钢 ']) {
    assert.equal(normalizeStoredMaterial(material), '不锈钢')
  }
  for (const material of ['未知材质', '不锈钢未知', 'toString', 'constructor']) assert.equal(normalizeStoredMaterial(material), material)
  for (const material of [null, undefined, '', '  ']) assert.equal(normalizeStoredMaterial(material), '')
  assert.equal(normalizeMaterial('未知材质'), '')
  assert.equal(normalizeMaterial('304不锈钢'), '')
})

test('unknown names and inherited object properties never match a gold rule', () => {
  for (const material of ['未知材质', 'toString', 'constructor', '__proto__', '14K金未知', '']) {
    assert.equal(isGoldMaterial(material), false)
    assert.equal(isSilverMaterial(material), false)
    assert.equal(getGoldValueRule(material), undefined)
  }
})
