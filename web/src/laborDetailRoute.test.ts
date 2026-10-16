import assert from 'node:assert/strict'
import test from 'node:test'
import { getLaborDetailId } from './laborDetailRoute'

test('parses only labor detail paths and decodes the record id', () => {
  assert.equal(getLaborDetailId('/labor-fee/rec_123'), 'rec_123')
  assert.equal(getLaborDetailId('/labor-fee/rec%2F123'), 'rec/123')
  assert.equal(getLaborDetailId('/labor-fee/%E0%A4%A'), null)
  assert.equal(getLaborDetailId('/labor-fee'), null)
  assert.equal(getLaborDetailId('/labor-fee/rec_123/extra'), null)
  assert.equal(getLaborDetailId('/quotes/rec_123'), null)
})
