import assert from 'node:assert/strict'
import test from 'node:test'
import { productionClipboardCopyWarning, productionClipboardHtmlCell } from './productionClipboardHtml'

test('text columns export text hints without converting leading zeroes, long IDs or formula-like text', () => {
  for (const value of ['00123', '123456789012345678', '=1+2', '2026/10/30']) {
    const html = productionClipboardHtmlCell('mabangOrder', value)
    assert.ok(html.includes('data-aibj-type="text"'))
    assert.ok(html.includes('mso-number-format:'))
    assert.ok(html.endsWith('>' + value + '</td>'))
    assert.equal(html.includes('data-aibj-number='), false)
  }
})
test('numeric columns carry exact string values and text HTML remains escaped', () => {
  assert.match(productionClipboardHtmlCell('orderQuantity', '0'), /data-aibj-number="0"/)
  assert.match(productionClipboardHtmlCell('remark', '<script>\n"&'), /&lt;script&gt;<br style="mso-data-placement:same-cell">&quot;&amp;/)
})

test('native tab warning only concerns tabs inside a cell, not TSV column separators', () => {
  assert.equal(productionClipboardCopyWarning('A\tB\nC\tD'), null)
  assert.match(productionClipboardCopyWarning('"A\tB"\tC')!, /Excel\/WPS.*Tab.*空格/)
})

test('formula-like text warns about plain-text receivers without rewriting the content', () => {
  assert.match(productionClipboardCopyWarning('=1+2')!, /纯文本.*公式.*文本粘贴/)
  assert.equal(productionClipboardCopyWarning('00123\t123456789012345678'), null)
  assert.match(productionClipboardHtmlCell('remark', '=1+2'), /x:str/)
})
