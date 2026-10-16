import assert from 'node:assert/strict'
import test from 'node:test'
import { productDetailSchema } from './quote-product-policy.js'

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
