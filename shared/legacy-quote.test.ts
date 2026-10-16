import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEFAULT_LEGACY_QUOTE_PUBLIC_BASE_URL,
  isLegacyImportedQuote,
  keepLocalLegacyQuoteFields,
  legacyQuoteDetailUrl,
  legacyQuoteFeishuWriteFields,
  quoteLegacyDetails,
  quoteLegacySystemId,
  stripLegacyQuoteFields,
} from './legacy-quote.js'

test('reads 旧系统ID from plain text or Feishu text objects', () => {
  assert.equal(quoteLegacySystemId({ 旧系统ID: ' recOld1 ' }), 'recOld1')
  assert.equal(quoteLegacySystemId({ 旧系统ID: { text: 'recOld2' } }), 'recOld2')
  assert.equal(quoteLegacySystemId({ 旧系统ID: [{ text: 'recOld3' }] }), 'recOld3')
  assert.equal(quoteLegacySystemId({ 旧系统ID: '' }), '')
  assert.equal(isLegacyImportedQuote({ 旧系统ID: 'recOld1' }), true)
  assert.equal(isLegacyImportedQuote({ 材质: 'S925' }), false)
})

test('keeps local 旧系统ID and 旧报价明细 when inbound values are empty', () => {
  const incoming: Record<string, unknown> = { 旧系统ID: '', 旧报价明细: null, 材质: 'S925' }
  keepLocalLegacyQuoteFields(incoming, { 旧系统ID: 'recOld1', 旧报价明细: '{"items":[]}' })
  assert.equal(incoming.旧系统ID, 'recOld1')
  assert.equal(incoming.旧报价明细, '{"items":[]}')
  keepLocalLegacyQuoteFields(incoming, { 旧系统ID: 'recIgnored', 旧报价明细: 'ignored' })
  assert.equal(incoming.旧系统ID, 'recOld1')
  assert.equal(quoteLegacyDetails(incoming), '{"items":[]}')
})

test('strips legacy fields from copied quotes and only writes non-empty Feishu values', () => {
  const fields: Record<string, unknown> = { 旧系统ID: 'recOld1', 旧报价明细: '明细', 材质: '铜' }
  assert.deepEqual(legacyQuoteFeishuWriteFields(fields), { 旧系统ID: 'recOld1', 旧报价明细: '明细' })
  stripLegacyQuoteFields(fields)
  assert.equal(fields.旧系统ID, undefined)
  assert.equal(fields.旧报价明细, undefined)
  assert.equal(fields.材质, '铜')
  assert.deepEqual(legacyQuoteFeishuWriteFields({ 材质: '铜' }), {})
})

test('builds the old-system quote detail URL from the public base and record id', () => {
  assert.equal(
    legacyQuoteDetailUrl(undefined, 'recvvsqAVdHMOw'),
    `${DEFAULT_LEGACY_QUOTE_PUBLIC_BASE_URL}/?recordId=recvvsqAVdHMOw`,
  )
  assert.equal(
    legacyQuoteDetailUrl('https://old.example/', 'rec 1'),
    'https://old.example/?recordId=rec%201',
  )
  assert.equal(legacyQuoteDetailUrl('https://old.example', '  '), null)
  assert.equal(legacyQuoteDetailUrl('not-a-url', 'recOld1'), null)
})
