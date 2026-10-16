import assert from 'node:assert/strict'
import test from 'node:test'
import { jsonbParam, parseJsonArray, parseJsonObject } from '../../shared/json.js'

test('encodes JavaScript arrays as JSON text for jsonb bind parameters', () => {
  const rows = [
    { quantity: '', subtotal: '', note: '' },
    { quantity: '1', subtotal: '0.40', note: '' },
  ]
  const encoded = jsonbParam(rows)
  assert.equal(encoded.startsWith('['), true)
  assert.equal(encoded.startsWith('{'), false)
  assert.deepEqual(JSON.parse(encoded), rows)
  assert.equal(jsonbParam([]), '[]')
  assert.throws(() => jsonbParam(undefined), /jsonb_param_invalid/)
})

test('parses JSON objects and rejects malformed runtime values', () => {
  assert.deepEqual(parseJsonObject('{"localId":"quote-1"}'), { localId: 'quote-1' })
  assert.deepEqual(parseJsonObject({ ok: true }), { ok: true })
  assert.equal(parseJsonObject('{bad'), null)
  assert.equal(parseJsonObject('[]'), null)
  assert.equal(parseJsonObject(null), null)
})

test('parses bounded JSON arrays and rejects oversized or non-array values', () => {
  assert.deepEqual(parseJsonArray('[1,2]', { maxItems: 2, maxChars: 10 }), [1, 2])
  assert.equal(parseJsonArray('[1,2,3]', { maxItems: 2 }), null)
  assert.equal(parseJsonArray('{"value":1}'), null)
  assert.equal(parseJsonArray('[1]', { maxChars: 2 }), null)
  assert.equal(parseJsonArray(null), null)
})
