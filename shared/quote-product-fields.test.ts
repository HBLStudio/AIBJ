import assert from 'node:assert/strict'
import test from 'node:test'
import { quoteProductFieldValue } from './quote-product-fields.js'

test('current product fields override recognition including an explicit clear', () => {
  const fields: Record<string, unknown> = { 识别结果: '{"规格":"链长：7inch","品质要求":"高品质"}' }
  assert.equal(quoteProductFieldValue(fields, '规格'), '链长：7inch')
  fields.规格 = '链长：8inch'
  fields.品质要求 = '普通品质'
  assert.equal(quoteProductFieldValue(fields, '规格'), '链长：8inch')
  assert.equal(quoteProductFieldValue(fields, '品质要求'), '普通品质')
  fields.规格 = ''
  assert.equal(quoteProductFieldValue(fields, '规格'), '')
  assert.equal(fields.识别结果, '{"规格":"链长：7inch","品质要求":"高品质"}')
})
