import assert from 'node:assert/strict'
import test from 'node:test'
import { productionEditorPaste } from './productionEditorPaste'

const options = { multiline: true, numeric: false, maxLength: 8000 }
test('editing inserts clipboard text at the caret and replaces only the selected substring', () => {
  assert.deepEqual(productionEditorPaste('123456', 2, 4, '中文\tA\nB', options), { value: '12中文\tA\nB56', caret: 8 })
  assert.equal(productionEditorPaste('00123', 0, 0, '🔧', options).value, '🔧00123')
})
test('single line and length errors preserve the original value rather than stripping or truncating it', () => {
  assert.throws(() => productionEditorPaste('keep', 0, 0, 'a\nb', { ...options, multiline: false }), /退出编辑/)
  assert.throws(() => productionEditorPaste('keep', 0, 0, 'more', { ...options, maxLength: 5 }), /原内容已保留/)
})
test('numeric editing replaces the complete value and rejects unsupported formatting or lost precision', () => {
  const numeric = { multiline: false, numeric: true, maxLength: -1 }
  assert.deepEqual(productionEditorPaste('12', null, null, '0', numeric), { value: '0', caret: 1 })
  for (const value of ['-1', '1,234', '123456789012345678', '9007199254740993.0', '9e17']) assert.throws(() => productionEditorPaste('12', null, null, value, numeric))
})
