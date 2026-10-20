import assert from 'node:assert/strict'
import test from 'node:test'
import { parseLaborConfirmationAmounts, parseLaborMoney, splitLaborSaveFields } from './labor-money.js'

test('parses empty labor money as null', () => {
  assert.deepEqual(parseLaborMoney(''), { ok: true, value: null })
  assert.deepEqual(parseLaborMoney('  '), { ok: true, value: null })
  assert.deepEqual(parseLaborMoney(null), { ok: true, value: null })
})

test('parses non-negative labor money and rejects invalid values', () => {
  assert.deepEqual(parseLaborMoney(0), { ok: true, value: 0 })
  assert.deepEqual(parseLaborMoney('12.5'), { ok: true, value: 12.5 })
  assert.deepEqual(parseLaborMoney('1,280.00'), { ok: true, value: 1280 })
  assert.equal(parseLaborMoney('-1').ok, false)
  assert.equal(parseLaborMoney('abc').ok, false)
  assert.equal(parseLaborMoney({ amount: 1 }).ok, false)
})

test('splits confirmation amounts from Feishu write fields', () => {
  const split = splitLaborSaveFields({
    工费: '10',
    最终价格: '3200',
    最终版费: '',
    材质: 'S925',
    银价: '16',
    链接: 'https://example.com',
    半成品重量: '1.2',
    生产要求: '抛光后过蜡',
    未知字段: 'x',
  })
  assert.deepEqual(split.feishuFields, { 工费: '10', 银价: '16', 链接: 'https://example.com', 半成品重量: '1.2' })
  assert.deepEqual(split.localPayloadFields, { 材质: 'S925', 生产要求: '抛光后过蜡' })
  assert.deepEqual(split.localConfirmationFields, { 最终价格: '3200', 最终版费: '' })
})

test('parses confirmation amounts and names the invalid field', () => {
  assert.deepEqual(parseLaborConfirmationAmounts({ 最终价格: '3200', 最终版费: '' }), { ok: true, finalPrice: 3200, finalPlateFee: null })
  assert.deepEqual(parseLaborConfirmationAmounts({ 最终价格: '-1' }), { ok: false, error: 'labor_final_price_invalid' })
  assert.deepEqual(parseLaborConfirmationAmounts({ 最终版费: 'nope' }), { ok: false, error: 'labor_final_plate_fee_invalid' })
})
