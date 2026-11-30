import assert from 'node:assert/strict'
import test from 'node:test'
import { buildHighlightedParts } from './SearchHighlight'

test('buildHighlightedParts highlights multiple case-insensitive keywords without regex injection', () => {
  const parts = buildHighlightedParts('SKU-123 (S925) + 123', ['123', '(s925)'])
  assert.deepEqual(parts, [
    { text: 'SKU-', match: false },
    { text: '123', match: true },
    { text: ' ', match: false },
    { text: '(S925)', match: true },
    { text: ' + ', match: false },
    { text: '123', match: true },
  ])
})

test('buildHighlightedParts prefers longest overlapping term', () => {
  const parts = buildHighlightedParts('AB12345', ['12', '1234'])
  assert.deepEqual(parts, [
    { text: 'AB', match: false },
    { text: '1234', match: true },
    { text: '5', match: false },
  ])
})

test('buildHighlightedParts centers long text around deep matches when snippet mode is enabled', () => {
  const longText = `${'电镀加厚说明'.repeat(12)}重点型号123需要单独包装`
  const parts = buildHighlightedParts(longText, ['123'], { snippet: true })
  assert.equal(parts[0]?.text.startsWith('…'), true)
  assert.equal(parts.some((part) => part.match && part.text === '123'), true)
  assert.equal(parts.map((part) => part.text).join('').length < longText.length, true)
})

test('buildHighlightedParts keeps original start when match is already near the beginning', () => {
  const parts = buildHighlightedParts('型号123需要加厚处理', ['123'], { snippet: true })
  assert.equal(parts[0]?.text, '型号')
  assert.equal(parts[1]?.match, true)
  assert.equal(parts[1]?.text, '123')
})
