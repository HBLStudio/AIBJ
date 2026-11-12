import assert from 'node:assert/strict'
import test from 'node:test'
import { formatSelectionTsv } from './dataWorkspaceSelection'
import { parseProductionClipboardData, productionClipboardHasMatrix } from './productionClipboardData'

test('image HTML has room for actual image bytes while text keeps the existing character limit', () => {
  assert.doesNotThrow(() => parseProductionClipboardData('', '<img src="data:image/png;base64,' + 'A'.repeat(25 * 1024 * 1024) + '">'))
  assert.doesNotThrow(() => parseProductionClipboardData('', '<table><tr><td><img src="data:image/png;base64,' + 'A'.repeat(2_000_001) + '"></td></tr></table>'))
  assert.throws(() => parseProductionClipboardData('a'.repeat(2_000_001), '<table><tr><td><img src="x"></td></tr></table>'), /200 万/)
})

test('TSV round trip retains leading zeroes, long identifiers, quotes, tabs, newlines and empty cells', () => {
  const cells = [['00123', '123456789012345678', '中文🔧'], ['"quote"', 'tab\tinside', '第一行\n第二行'], ['', '0', ' leading and trailing ']]
  assert.deepEqual(parseProductionClipboardData(formatSelectionTsv(cells)).cells, cells)
  assert.deepEqual(parseProductionClipboardData('\r\n').cells, [['']])
  assert.deepEqual(parseProductionClipboardData('a\tb\r\nc\r\n').cells, [['a', 'b'], ['c', '']])
})
test('oversized and malformed payloads fail before they can create a draft', () => {
  assert.throws(() => parseProductionClipboardData('"unclosed\tvalue'), /双引号未闭合/)
  assert.throws(() => parseProductionClipboardData('"closed"extra'), /引号格式不完整/)
  assert.throws(() => parseProductionClipboardData(Array(201).fill('a').join('\n')), /200 行/)
  assert.throws(() => parseProductionClipboardData(Array(10001).fill('a').join('\t')), /10000/)
  assert.throws(() => parseProductionClipboardData('a'.repeat(2_000_001)), /200 万字符/)
})
test('matrix detection separates a single clipboard image from multi-cell and merged tables', () => {
  assert.equal(productionClipboardHasMatrix('<table><tr><td><img src="x"></td></tr></table>'), false)
  assert.equal(productionClipboardHasMatrix('<table><tr><td>x</td><td>y</td></tr></table>'), true)
  assert.equal(productionClipboardHasMatrix('<table><tr><td colspan="2">x</td></tr></table>'), true)
  assert.equal(productionClipboardHasMatrix('<p>ordinary text</p>'), false)
})
