import assert from 'node:assert/strict'
import test from 'node:test'
import { productionClipboardDisplayNumber as decode } from './productionClipboardNumber'

const english = 'mso-displayed-decimal-separator:".";mso-displayed-thousand-separator:",";'
const european = 'mso-displayed-decimal-separator:",";mso-displayed-thousand-separator:".";'

test('native spreadsheet display numbers require explicit separators and valid grouping', () => {
  assert.equal(decode('1,234.50', english), '1234.50')
  assert.equal(decode('-12,345.67', english), '-12345.67')
  assert.equal(decode('1.234,50', european), '1234.50')
  for (const value of ['1,23', '12,34,567', '2026/10/30', '12.5%', '$1,234.50', '1.234,50']) assert.equal(decode(value, english), undefined)
  assert.equal(decode('1,234.50', ''), undefined)
  assert.equal(decode('1,234.50', english, 'mso-number-format:"\\@"'), undefined)
  assert.equal(decode('1,234.50', english, '', true), undefined)
  assert.equal(decode('1,234.50', english, 'yyyy/mm/dd'), undefined)
})
