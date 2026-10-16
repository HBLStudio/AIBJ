import assert from 'node:assert/strict'
import test from 'node:test'
import { getQuoteDetailId } from './quoteDetailRoute'

test('parses only quote detail paths and decodes the record id', () => {
  assert.equal(getQuoteDetailId('/quotes/rec_123'), 'rec_123')
  assert.equal(getQuoteDetailId('/quotes/rec%2F123'), 'rec/123')
  assert.equal(getQuoteDetailId('/quotes/%E0%A4%A'), null)
  assert.equal(getQuoteDetailId('/quotes'), null)
  assert.equal(getQuoteDetailId('/quotes/rec_123/extra'), null)
  assert.equal(getQuoteDetailId('/labor-fee/rec_123'), null)
})
