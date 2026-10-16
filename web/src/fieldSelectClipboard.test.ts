import assert from 'node:assert/strict'
import test from 'node:test'
import { MATERIAL_OPTIONS, STYLE_OPTIONS } from '../../shared/quote-product-options'
import {
  fieldSelectClipboardPlainText,
  fieldSelectCopyText,
  filterFieldSelectItems,
  isFieldSelectClipboardBlockedByModal,
  isFieldSelectPointerOver,
  matchFieldSelectClipboard,
} from './fieldSelectClipboard'

test('copies the current non-empty field value and skips blanks', () => {
  assert.equal(fieldSelectCopyText('S925'), 'S925')
  assert.equal(fieldSelectCopyText(' 耳钉 '), '耳钉')
  assert.equal(fieldSelectCopyText(''), null)
  assert.equal(fieldSelectCopyText('   '), null)
})

test('reads trimmed plain text and ignores empty clipboard payloads', () => {
  const clipboard = (text: string) => ({ getData: (type: string) => type === 'text/plain' ? text : '' }) as DataTransfer
  assert.equal(fieldSelectClipboardPlainText(clipboard(' 14K ')), '14K')
  assert.equal(fieldSelectClipboardPlainText(clipboard('   ')), null)
  assert.equal(fieldSelectClipboardPlainText(null), null)
})

test('pastes a material or style only when the text matches that field\'s options', () => {
  assert.equal(matchFieldSelectClipboard('S925', MATERIAL_OPTIONS), 'S925')
  assert.equal(matchFieldSelectClipboard(' s925 ', MATERIAL_OPTIONS), 'S925')
  assert.equal(matchFieldSelectClipboard('S925银', MATERIAL_OPTIONS), 'S925')
  assert.equal(matchFieldSelectClipboard('18K金', MATERIAL_OPTIONS), '18K')
  assert.equal(matchFieldSelectClipboard('耳钉', STYLE_OPTIONS), '耳钉')
  assert.equal(matchFieldSelectClipboard(' 素链-项链 ', STYLE_OPTIONS), '素链-项链')
  assert.equal(matchFieldSelectClipboard('耳钉', MATERIAL_OPTIONS), null)
  assert.equal(matchFieldSelectClipboard('S925', STYLE_OPTIONS), null)
  assert.equal(matchFieldSelectClipboard('手链', STYLE_OPTIONS), null)
  assert.equal(matchFieldSelectClipboard('未知材质', MATERIAL_OPTIONS), null)
  assert.equal(matchFieldSelectClipboard('', MATERIAL_OPTIONS), null)
})

test('treats CSS :hover on the field or menu as hovering', () => {
  const hovered = { matches: (selector: string) => selector === ':hover' }
  const idle = { matches: () => false }
  assert.equal(isFieldSelectPointerOver([hovered, idle]), true)
  assert.equal(isFieldSelectPointerOver([idle, null]), false)
  assert.equal(isFieldSelectPointerOver([]), false)
})

test('blocks clipboard shortcuts only when another modal does not contain the field', () => {
  const field = {} as Node
  const containing = { contains: (node: Node) => node === field }
  const other = { contains: () => false }
  assert.equal(isFieldSelectClipboardBlockedByModal(field, [containing]), false)
  assert.equal(isFieldSelectClipboardBlockedByModal(field, [containing, other]), true)
  assert.equal(isFieldSelectClipboardBlockedByModal(field, []), false)
  assert.equal(isFieldSelectClipboardBlockedByModal(null, [other]), false)
})

test('filters dropdown options by label or value', () => {
  const items = STYLE_OPTIONS.map((value) => ({ value, label: value }))
  assert.deepEqual(filterFieldSelectItems(items, ''), items)
  assert.deepEqual(
    filterFieldSelectItems(items, ' 耳 ').map((item) => item.value),
    ['耳圈', '耳钉', '耳夹'],
  )
  assert.deepEqual(filterFieldSelectItems(items, '戒指').map((item) => item.value), ['戒指'])
  assert.deepEqual(filterFieldSelectItems(items, '不存在'), [])
})
