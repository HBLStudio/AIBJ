import assert from 'node:assert/strict'
import test from 'node:test'
import { escapeXmlText, normalizeRecordIdWatermarkText, recordIdWatermarkBackground } from './RecordIdWatermark'

test('normalizeRecordIdWatermarkText drops empty, whitespace and local UUID ids', () => {
  assert.equal(normalizeRecordIdWatermarkText(null), null)
  assert.equal(normalizeRecordIdWatermarkText(undefined), null)
  assert.equal(normalizeRecordIdWatermarkText(''), null)
  assert.equal(normalizeRecordIdWatermarkText('   '), null)
  assert.equal(normalizeRecordIdWatermarkText(' recvvbXH2pHSgo '), 'recvvbXH2pHSgo')
  assert.equal(normalizeRecordIdWatermarkText('792a5f7a-0970-4d16-84d6-7de48334dd20'), null)
})

test('escapeXmlText encodes characters that would break an svg data uri', () => {
  assert.equal(escapeXmlText(`rec&<"'>`), 'rec&amp;&lt;&quot;&apos;&gt;')
})

test('recordIdWatermarkBackground tiles the escaped record id', () => {
  assert.equal(recordIdWatermarkBackground(''), null)
  const background = recordIdWatermarkBackground('recvvbXH2pHSgo')
  assert.ok(background)
  assert.match(background, /^url\("data:image\/svg\+xml,/)
  assert.match(background, /recvvbXH2pHSgo/)
  const encoded = recordIdWatermarkBackground('rec&id')
  assert.ok(encoded)
  assert.match(encoded, /rec%26amp%3Bid/)
  assert.doesNotMatch(encoded, /rec&id/)
})
