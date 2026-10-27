import assert from 'node:assert/strict'
import test from 'node:test'
import { moveImportTab } from './NewQuoteModalChrome'

test('new quote import tabs wrap with left and right arrow navigation', () => {
  assert.equal(moveImportTab('single', 'previous'), 'excel')
  assert.equal(moveImportTab('single', 'next'), 'multiple')
  assert.equal(moveImportTab('multiple', 'next'), 'excel')
  assert.equal(moveImportTab('excel', 'next'), 'single')
})
