import assert from 'node:assert/strict'
import test from 'node:test'
import { quoteHasReturnMarker } from './quote-store-records.js'

test('return marker follows status or the historical 退回标记 field', () => {
  assert.equal(quoteHasReturnMarker({}, 'returned'), true)
  assert.equal(quoteHasReturnMarker({ fields: { 退回标记: '退回业务' } }, 'business_confirmation'), true)
  assert.equal(quoteHasReturnMarker({ fields: {} }, 'business_confirmation'), false)
})
