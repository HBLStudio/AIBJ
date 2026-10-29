import assert from 'node:assert/strict'
import test from 'node:test'
import { laborRelatedCalculationFields, laborWorkingMaterialStyle } from './labor-material.js'

test('labor material prefers the page selection over related quote and payload', () => {
  assert.deepEqual(laborWorkingMaterialStyle({
    previewMaterial: 'S925',
    previewStyle: '套链（链条+吊坠）',
    relatedFields: { 材质: '14K', 款式: '戒指' },
    calculationFields: { 材质: '18K', 款式: '耳钉' },
    payloadFields: { 材质: '9K', 款式: '吊坠' },
  }), { material: 'S925', style: '套链（链条+吊坠）' })
})

test('labor material falls back to payload then related quote then calculation', () => {
  assert.equal(laborWorkingMaterialStyle({
    relatedFields: { 材质: [{ text: 'S925' }] },
    payloadFields: { 材质: '14K' },
  }).material, '14K')
  assert.equal(laborWorkingMaterialStyle({
    relatedFields: { 款式: '吊坠' },
    payloadFields: { 款式: '套链（链条+吊坠）' },
  }).style, '套链（链条+吊坠）')
  assert.equal(laborWorkingMaterialStyle({
    relatedFields: { 材质: 'S925', 款式: '吊坠' },
    payloadFields: {},
  }).style, '吊坠')
  assert.equal(laborWorkingMaterialStyle({
    calculationFields: { 材质: 'S925' },
    payloadFields: { 材质: '14K' },
  }).material, '14K')
  assert.equal(laborWorkingMaterialStyle({
    payloadFields: { 材质: '14K' },
  }).material, '14K')
  assert.equal(laborWorkingMaterialStyle({
    previewMaterial: '  ',
    payloadFields: { 材质: 'S925' },
  }).material, 'S925')
})

test('unwraps calculation input fields for material fallback', () => {
  assert.deepEqual(laborRelatedCalculationFields({
    calculation_inputs: { inputs: { fields: { 材质: 'S925', 款式: '戒指' } } },
  }), { 材质: 'S925', 款式: '戒指' })
  assert.deepEqual(laborRelatedCalculationFields(null), {})
})

test('normalizes legacy labor material names from every working source', () => {
  for (const input of [
    { previewMaterial: ' S925银 ' },
    { payloadFields: { 材质: 'S925银' } },
    { relatedFields: { 材质: [{ text: 'S925银' }] } },
    { calculationFields: { 材质: 'S925银' } },
  ]) {
    assert.equal(laborWorkingMaterialStyle(input).material, 'S925')
  }
  assert.equal(laborWorkingMaterialStyle({ payloadFields: { 材质: '14K金' } }).material, '14K')
  assert.equal(laborWorkingMaterialStyle({ payloadFields: { 材质: '合金' } }).material, '合金')
  assert.equal(laborWorkingMaterialStyle({ payloadFields: { 材质: '未知材质' } }).material, '未知材质')
})
