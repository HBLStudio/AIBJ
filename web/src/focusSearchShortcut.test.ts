import assert from 'node:assert/strict'
import test from 'node:test'
import { canFocusSearchInput, findBlockingAriaModal, handleSearchInputEscape, isFocusSearchShortcut } from './focusSearchShortcut'

test('treats Ctrl+F and Cmd+F as the in-app search shortcut', () => {
  assert.equal(isFocusSearchShortcut({ key: 'f', ctrlKey: true, metaKey: false }), true)
  assert.equal(isFocusSearchShortcut({ key: 'F', ctrlKey: true, metaKey: false }), true)
  assert.equal(isFocusSearchShortcut({ key: 'f', ctrlKey: false, metaKey: true }), true)
})

test('does not steal browser find for other modifier combinations', () => {
  assert.equal(isFocusSearchShortcut({ key: 'f', ctrlKey: false, metaKey: false }), false)
  assert.equal(isFocusSearchShortcut({ key: 'f', ctrlKey: true, metaKey: false, shiftKey: true }), false)
  assert.equal(isFocusSearchShortcut({ key: 'f', ctrlKey: true, metaKey: false, altKey: true }), false)
  assert.equal(isFocusSearchShortcut({ key: 'F5', ctrlKey: true, metaKey: false }), false)
  assert.equal(isFocusSearchShortcut({ key: 'g', ctrlKey: true, metaKey: false }), false)
})

test('ignores composing and already handled keydowns', () => {
  assert.equal(isFocusSearchShortcut({ key: 'f', ctrlKey: true, metaKey: false, isComposing: true }), false)
  assert.equal(isFocusSearchShortcut({ key: 'f', ctrlKey: true, metaKey: false, defaultPrevented: true }), false)
})

test('does not focus a missing, disabled or read-only search input', () => {
  assert.equal(canFocusSearchInput(null, false), false)
  assert.equal(canFocusSearchInput({ disabled: true, readOnly: false }, false), false)
  assert.equal(canFocusSearchInput({ disabled: false, readOnly: true }, false), false)
  assert.equal(canFocusSearchInput({ disabled: false, readOnly: false }, true), false)
  assert.equal(canFocusSearchInput({ disabled: false, readOnly: false }, false), true)
})

test('search Escape clears text then blurs an empty box, and ignores IME composition', () => {
  const log = { calls: [] as string[] }
  const handlers = { onClear: () => { log.calls.push('clear') }, onBlur: () => { log.calls.push('blur') } }
  const event = (key: string, isComposing = false) => ({
    key,
    isComposing,
    preventDefault() { log.calls.push('prevent') },
  })
  assert.equal(handleSearchInputEscape(event('Enter'), 'sku', handlers), false)
  assert.equal(handleSearchInputEscape(event('Escape', true), 'sku', handlers), false)
  assert.deepEqual(log.calls, [])
  assert.equal(handleSearchInputEscape(event('Escape'), 'sku', handlers), true)
  assert.equal(handleSearchInputEscape(event('Escape'), '', handlers), true)
  assert.deepEqual(log.calls, ['prevent', 'clear', 'prevent', 'blur'])
})

test('treats a later aria-modal that does not contain the search as blocking', () => {
  const input = { id: 'search' } as unknown as Node
  const containing = { contains: (node: Node) => node === input }
  const covering = { contains: () => false }
  const outer = { contains: () => true }
  assert.equal(findBlockingAriaModal(input, [containing]), null)
  assert.equal(findBlockingAriaModal(input, [covering]), covering)
  assert.equal(findBlockingAriaModal(input, [containing, covering]), covering)
  assert.equal(findBlockingAriaModal(input, [outer, containing]), null)
})
