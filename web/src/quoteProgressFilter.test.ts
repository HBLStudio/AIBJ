import assert from 'node:assert/strict'
import test from 'node:test'
import {
  isQuoteProgressFilterField,
  QUOTE_PROGRESS_FILTER_FIELDS,
  quoteProgressFilterActive,
} from './QuoteProgressFilterMenu'

test('progress filter fuses salesperson, quoter, status and the three times', () => {
  assert.deepEqual(QUOTE_PROGRESS_FILTER_FIELDS.map((item) => item.field), [
    'salesperson',
    'quoter',
    'status',
    'submittedAt',
    'reviewSubmittedAt',
    'approvedAt',
  ])
  assert.equal(isQuoteProgressFilterField('progress'), false)
  assert.equal(isQuoteProgressFilterField('salesperson'), true)
  assert.equal(isQuoteProgressFilterField('reviewSubmittedAt'), true)
  assert.equal(quoteProgressFilterActive([], ''), false)
  assert.equal(quoteProgressFilterActive([{ field: 'sku' }], 'customer'), false)
  assert.equal(quoteProgressFilterActive([{ field: 'status' }], ''), true)
  assert.equal(quoteProgressFilterActive([], 'submittedAt'), true)
  assert.equal(quoteProgressFilterActive([{ field: 'quoter' }], 'sku'), true)
})
