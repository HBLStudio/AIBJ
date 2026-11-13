import assert from 'node:assert/strict'
import test from 'node:test'
import { requestCorrelationId } from './request-correlation.js'

test('request correlation accepts one UUID and rejects arbitrary, duplicate or oversized log content', () => {
  const id = '2c6727f4-7877-46fe-a596-03cc8a7263a9'
  assert.equal(requestCorrelationId(id.toUpperCase()), id)
  for (const value of [undefined, '', 'secret', 'x\nInjected log', [id, id], 'a'.repeat(10000)]) {
    const generated = requestCorrelationId(value)
    assert.match(generated, /^[0-9a-f-]{36}$/)
    assert.notEqual(generated, value)
  }
})
