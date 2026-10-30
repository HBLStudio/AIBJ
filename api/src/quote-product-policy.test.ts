import assert from 'node:assert/strict'
import test from 'node:test'
import { productDetailSchema, productDetailValidationMessage } from './quote-product-policy.js'

test('product detail schema trims supported fields', () => {
  const parsed = productDetailSchema.safeParse({ description: '  pendant  ', customer: '  AIBJ  ', sku: '  SKU-1  ', material: ' S925 ', style: ' 吊坠 ' })
  assert.equal(parsed.success, true)
  if (parsed.success) assert.deepEqual(parsed.data, { description: 'pendant', customer: 'AIBJ', sku: 'SKU-1', material: 'S925', style: '吊坠' })
})

test('product detail schema accepts a catalog row id without other fields', () => {
  const parsed = productDetailSchema.safeParse({ kGoldPlainChainBusinessId: '  KGSL-0001  ' })
  assert.equal(parsed.success, true)
  if (parsed.success) assert.equal(parsed.data.kGoldPlainChainBusinessId, 'KGSL-0001')
})

test('product detail schema rejects unsupported values and fields', () => {
  assert.equal(productDetailSchema.safeParse({ qualityRequirement: '未知品质' }).success, false)
  assert.equal(productDetailSchema.safeParse({ castingWeight: '12kg' }).success, false)
  assert.equal(productDetailSchema.safeParse({ description: 'ok', extra: true }).success, false)
})

test('product validation identifies the field and keeps submitted values private', () => {
  const cases: [unknown, string][] = [
    [{ customer: '私'.repeat(201) }, '客户名称不能超过200个字符。'],
    [{ description: '私'.repeat(10001) }, '产品描述不能超过10000个字符。'],
    [{ castingWeight: '3kg' }, '倒模重量请填写非负整数或小数，例如3或3.5。'],
    [{ qualityRequirement: '未知品质' }, '品质要求请选择普通品质或高品质。'],
    [{ specification: null }, '规格必须为文本，请刷新页面后重试。'],
    [{ privateField: '秘密' }, '报价包含不支持的字段，请刷新页面后重试。'],
  ]
  for (const [input, expected] of cases) {
    const parsed = productDetailSchema.safeParse(input)
    assert.equal(parsed.success, false)
    if (!parsed.success) assert.equal(productDetailValidationMessage(parsed.error), expected)
  }
})

test('product validation reports multiple invalid fields and accepts decimal weights', () => {
  const parsed = productDetailSchema.safeParse({ customer: 'x'.repeat(201), castingWeight: '-1' })
  assert.equal(parsed.success, false)
  if (!parsed.success) assert.equal(productDetailValidationMessage(parsed.error), '倒模重量请填写非负整数或小数，例如3或3.5。 客户名称不能超过200个字符。')
  for (const castingWeight of ['', '0', '3', '3.5']) assert.equal(productDetailSchema.safeParse({ castingWeight }).success, true)
})
