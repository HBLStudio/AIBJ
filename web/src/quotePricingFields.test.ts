import assert from 'node:assert/strict'
import test from 'node:test'
import { canEditQuoteSilverPrice, displayedSemiFinishedWeight, displayedSilverPrice, parseQuoteLinks, serializeQuoteLinks, shouldFollowActiveSilverPrice } from './quotePricingFields'

test('parses empty, single, comma, newline and JSON quote links', () => {
  assert.deepEqual(parseQuoteLinks(null), [])
  assert.deepEqual(parseQuoteLinks('  '), [])
  assert.deepEqual(parseQuoteLinks('https://example.com/a'), ['https://example.com/a'])
  assert.deepEqual(parseQuoteLinks('https://a.com, https://b.com'), ['https://a.com', 'https://b.com'])
  assert.deepEqual(parseQuoteLinks('https://a.com\nhttps://b.com'), ['https://a.com', 'https://b.com'])
  assert.deepEqual(parseQuoteLinks('["https://a.com","https://b.com"]'), ['https://a.com', 'https://b.com'])
})

test('serializes one link as text and multiple as JSON', () => {
  assert.equal(serializeQuoteLinks([]), '')
  assert.equal(serializeQuoteLinks(['https://a.com']), 'https://a.com')
  assert.equal(serializeQuoteLinks(['https://a.com', 'https://b.com']), '["https://a.com","https://b.com"]')
})

test('prefers live derived semi-finished weight over the stored pricing value', () => {
  assert.equal(displayedSemiFinishedWeight(undefined, '0.58'), '0.58')
  assert.equal(displayedSemiFinishedWeight('9.22', '0.58'), '9.22')
  assert.equal(displayedSemiFinishedWeight('0', '0.58'), '0')
  assert.equal(displayedSemiFinishedWeight('', '0.58'), '')
})

test('sales view cannot edit silver price even if the quote is writable', () => {
  assert.equal(canEditQuoteSilverPrice(true, false, true), false)
  assert.equal(canEditQuoteSilverPrice(true, true, true), false)
  assert.equal(canEditQuoteSilverPrice(false, false, true), false)
  assert.equal(canEditQuoteSilverPrice(false, true, true), true)
  assert.equal(canEditQuoteSilverPrice(false, undefined, true), true)
})

test('approved quotes keep the stored silver price instead of the live automatic price', () => {
  assert.equal(shouldFollowActiveSilverPrice(undefined, 'auto'), true)
  assert.equal(shouldFollowActiveSilverPrice(true, 'auto'), true)
  assert.equal(shouldFollowActiveSilverPrice(false, 'auto'), false)
  assert.equal(shouldFollowActiveSilverPrice(true, 'manual'), false)
  assert.equal(displayedSilverPrice('16', 'auto', '15.000000', false), '16')
  assert.equal(displayedSilverPrice('', 'auto', '15.000000', false), '')
  assert.equal(displayedSilverPrice('', 'auto', '15.000000', true), '15.000000')
  assert.equal(displayedSilverPrice('', 'manual', '15.000000', true), '')
})
