import assert from 'node:assert/strict'
import test from 'node:test'
import { inspectQuoteCastingWeight, parseQuoteCastingWeight, readQuoteCastingWeight, setQuoteCastingWeight } from './quote-casting-weight.js'

test('parses only finite nonnegative weights, including zero and gram suffixes', () => {
  for (const [raw, expected] of [[0, 0], ['0', 0], ['23.50g', 23.5], [' 23.5 克 ', 23.5], ['.5G', 0.5], ['9.', 9]] as const) {
    assert.equal(parseQuoteCastingWeight(raw), expected)
  }
  for (const raw of [null, undefined, '', ' ', '-1', -1, NaN, Infinity, 'NaN', 'Infinity', 'abc4', '1.2.3', [], {}, true, '23.5kg']) {
    assert.equal(parseQuoteCastingWeight(raw), null, String(raw))
  }
})

test('classifies missing, single, equivalent, conflicting and invalid weight sources', () => {
  for (const [fields, state] of [
    [{}, 'none'],
    [{ 倒模重量: '0', 识别结果: ' ' }, 'top_only'],
    [{ 识别结果: '{"倒模重量":"23.5g"}' }, 'recognition_only'],
    [{ 倒模重量: 23.5, 识别结果: { 倒模重量: '23.50 克' } }, 'consistent'],
    [{ 倒模重量: '20', 识别结果: '{"倒模重量":"23.5"}' }, 'conflict'],
    [{ 倒模重量: '待确认', 识别结果: '{"倒模重量":"23.5"}' }, 'invalid'],
    [{ 倒模重量: '23.5', 识别结果: '{broken' }, 'invalid'],
    [{ 倒模重量: '23.5', 识别结果: '{"倒模重量":-1}' }, 'invalid'],
  ] as const) assert.equal(inspectQuoteCastingWeight(fields).state, state)
})

test('reads preserve existing top-level priority without silently repairing conflicts', () => {
  const conflict = { 倒模重量: '20', 识别结果: '{"倒模重量":"23.5"}' }
  assert.equal(readQuoteCastingWeight(conflict), 20)
  assert.equal(readQuoteCastingWeight({ 识别结果: '{"倒模重量":"23.5g"}' }), 23.5)
  assert.equal(readQuoteCastingWeight({ 倒模重量: 0, 识别结果: '{"倒模重量":"23.5"}' }), 0)
  assert.equal(readQuoteCastingWeight({ 倒模重量: 'bad', 识别结果: '{"倒模重量":"23.5"}' }), null)
  assert.equal(inspectQuoteCastingWeight(conflict).state, 'conflict')
})

test('successive edits and clearing change current weight without rewriting recognition', () => {
  const fields: Record<string, unknown> = { 倒模重量: '20', 识别结果: '{"倒模重量":"20","规格":"7inch"}' }
  setQuoteCastingWeight(fields, '23.5')
  assert.equal(fields.倒模重量, '23.5')
  assert.equal(readQuoteCastingWeight(fields), 23.5)
  assert.deepEqual(JSON.parse(String(fields.识别结果)), { 倒模重量: '20', 规格: '7inch' })
  setQuoteCastingWeight(fields, '25')
  assert.equal(readQuoteCastingWeight(fields), 25)
  setQuoteCastingWeight(fields, '')
  assert.equal(fields.倒模重量, '')
  assert.equal(readQuoteCastingWeight(fields), null)
  assert.equal(JSON.parse(String(fields.识别结果)).倒模重量, '20')
  assert.throws(() => setQuoteCastingWeight(fields, '-1'), /quote_casting_weight_invalid/)
  const malformedRecognition = { 识别结果: '{broken' }
  setQuoteCastingWeight(malformedRecognition, '23.5')
  assert.deepEqual(malformedRecognition, { 倒模重量: '23.5', 识别结果: '{broken' })
})
