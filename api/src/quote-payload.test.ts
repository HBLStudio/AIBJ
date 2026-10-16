import assert from 'node:assert/strict'
import test from 'node:test'
import { parseQuotePayload, quotePayloadFields, quoteShouldTriggerRecognition } from './quote-payload.js'

test('normalizes malformed quote payload roots without throwing', () => {
  assert.deepEqual(parseQuotePayload(null), { fields: {} })
  assert.deepEqual(parseQuotePayload([]), { fields: {} })
  assert.deepEqual(parseQuotePayload('invalid'), { fields: {} })
})

test('preserves payload metadata and accepts only object fields', () => {
  assert.deepEqual(parseQuotePayload({ source: { record_id: 'rec-1' }, fields: { 材质: 'S925' } }), {
    source: { record_id: 'rec-1' }, fields: { 材质: 'S925' },
  })
  assert.deepEqual(quotePayloadFields({ fields: ['invalid'] }), {})
})

test('bounds oversized payload and field key sets', () => {
  const metadata = Object.fromEntries(Array.from({ length: 205 }, (_, index) => [`meta${index}`, index]))
  const fields = Object.fromEntries(Array.from({ length: 205 }, (_, index) => [`field${index}`, index]))
  const parsed = parseQuotePayload({ ...metadata, fields })

  assert.equal(Object.keys(parsed).length, 200)
  assert.equal(Object.keys(parsed.fields).length, 200)
  assert.equal(parsed.fields.field199, 199)
  assert.equal(parsed.fields.field200, undefined)
})

test('bounds nested values while preserving valid sibling fields', () => {
  let tooDeep: unknown = 'leaf'
  for (let index = 0; index < 14; index += 1) tooDeep = { value: tooDeep }

  const parsed = parseQuotePayload({
    source: { record_id: 'rec-1', meta: { valid: true } },
    fields: {
      材质: 'S925',
      deep: tooDeep,
      huge: 'x'.repeat(256_001),
      invalid: Number.POSITIVE_INFINITY,
      attachments: [{ asset_id: 'asset-1' }, tooDeep, null],
    },
  })

  assert.equal(parsed.fields.材质, 'S925')
  assert.equal(parsed.fields.deep, undefined)
  assert.equal(parsed.fields.huge, undefined)
  assert.equal(parsed.fields.invalid, undefined)
  assert.deepEqual(parsed.fields.attachments, [{ asset_id: 'asset-1' }, null])
  assert.deepEqual(parsed.source, { record_id: 'rec-1', meta: { valid: true } })
})

test('new quotes trigger recognition and copies do not', () => {
  assert.equal(quoteShouldTriggerRecognition({ 触发识别: true, 识别状态: '识别中' }), true)
  assert.equal(quoteShouldTriggerRecognition({ 触发识别: false, 识别状态: '识别中' }), false)
  assert.equal(quoteShouldTriggerRecognition({ 识别状态: '识别中' }), true)
  assert.equal(quoteShouldTriggerRecognition({ 材质: 'S925' }), false)
  assert.equal(quoteShouldTriggerRecognition({ 触发识别: 'false' }), false)
  assert.equal(quoteShouldTriggerRecognition({ 触发识别: true, 旧系统ID: 'recOld1' }), true)
  assert.equal(quoteShouldTriggerRecognition({ 触发识别: false, 旧系统ID: 'recOld1' }), false)
})
