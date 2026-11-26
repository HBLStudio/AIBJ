import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeLaborLinksField } from './labor-field-save.js'

test('normalizeLaborLinksField accepts valid http/https links and empty values while rejecting unsafe schemes', () => {
  assert.equal(normalizeLaborLinksField(null), '')
  assert.equal(normalizeLaborLinksField('   '), '')
  assert.equal(normalizeLaborLinksField('example.com/sku'), 'https://example.com/sku')
  assert.equal(
    normalizeLaborLinksField(JSON.stringify(['https://a.example/1', 'b.example/2'])),
    JSON.stringify(['https://a.example/1', 'https://b.example/2']),
  )
  assert.throws(() => normalizeLaborLinksField('javascript:alert(1)'), /quote_links_invalid/)
  assert.throws(() => normalizeLaborLinksField('javascript:123'), /quote_links_invalid/)
  assert.throws(() => normalizeLaborLinksField(JSON.stringify(['https://a.example', 'data:text/html,x'])), /quote_links_invalid/)
  assert.throws(() => normalizeLaborLinksField(JSON.stringify(['example.com', 'https://example.com'])), /quote_links_duplicate/)
})
