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

test('final price keeps three decimals while plate fees keep two', () => {
  for (const value of ['3.547', 3.547, '0.001', 0.001, '0', 0, '', null]) {
    assert.deepEqual(parseLaborConfirmationAmounts({ 最终价格: value }), {
      ok: true, finalPrice: value === '' || value === null ? null : Number(value),
    })
  }
  for (const value of ['1.2345', 1.2345]) {
    assert.deepEqual(parseLaborConfirmationAmounts({ 最终价格: value, 最终版费: '1.234' }), {
      ok: true, finalPrice: 1.235, finalPlateFee: 1.23,
    })
  }
  assert.deepEqual(parseLaborConfirmationAmounts({ 最终价格: '-0.001' }), { ok: false, error: 'labor_final_price_invalid' })
  assert.deepEqual(parseLaborConfirmationAmounts({ 最终价格: 'NaN' }), { ok: false, error: 'labor_final_price_invalid' })
})

test('tiny numeric prices round to finite zero and unrepresentable maximums are rejected', () => {
  for (const value of [1e-7, Number.MIN_VALUE, 0.0004]) {
    assert.deepEqual(parseLaborConfirmationAmounts({ 最终价格: value }), { ok: true, finalPrice: 0 })
  }
  assert.deepEqual(parseLaborConfirmationAmounts({ 最终价格: 1.0005 }), { ok: true, finalPrice: 1.001 })
  for (const value of [1e16, '10000000000000000', '9999999999999999.999', Infinity, NaN]) {
    assert.deepEqual(parseLaborConfirmationAmounts({ 最终价格: value }), { ok: false, error: 'labor_final_price_invalid' })
  }
})

test('final price accepts pasted decimal text beyond four places and rounds it to three', () => {
  for (const [input, expected] of [
    ['0.01667', 0.017],
    ['1.23449', 1.234],
    ['1.23450', 1.235],
    ['0.00001', 0],
    ['0.00050', 0.001],
    ['0.000000000000000000000000001', 0],
    [' 1,234.56789 ', 1234.568],
  ] as const) {
    assert.deepEqual(parseLaborConfirmationAmounts({ 最终价格: input }), { ok: true, finalPrice: expected })
    assert.deepEqual(parseLaborConfirmationAmounts({ 最终价格: Number(input.trim().replaceAll(',', '')) }), {
      ok: true, finalPrice: expected,
    })
  }
})

test('long decimal final price input retains invalid value protection and other amount rules', () => {
  for (const input of ['-0.01667', '0.01.667', '0.01667元', '1e-5', 'Infinity', '9999999999999999.99999']) {
    assert.deepEqual(parseLaborConfirmationAmounts({ 最终价格: input }), { ok: false, error: 'labor_final_price_invalid' })
  }
  assert.deepEqual(parseLaborConfirmationAmounts({ 最终价格: '0.01667', 最终版费: '1.234' }), {
    ok: true, finalPrice: 0.017, finalPlateFee: 1.23,
  })
  assert.deepEqual(parseLaborConfirmationAmounts({ 最终版费: '0.01667' }), {
    ok: false, error: 'labor_final_plate_fee_invalid',
  })
})
