import assert from 'node:assert/strict'
import test from 'node:test'
import { family } from './quote-detail-model'

test('legacy material names use the canonical chain display family', () => {
  assert.equal(family('14K金'), '金')
  assert.equal(family('PT950金'), '金')
  assert.equal(family('S925银'), 'S925')
  assert.equal(family(' 铜 '), '铜')
  assert.equal(family('合金'), 'S925')
})
