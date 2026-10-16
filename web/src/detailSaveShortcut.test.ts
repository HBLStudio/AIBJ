import assert from 'node:assert/strict'
import test from 'node:test'
import { canInvokeDetailSave, isSaveShortcut } from './detailSaveShortcut'

test('treats Ctrl+S and Cmd+S as the in-app save shortcut', () => {
  assert.equal(isSaveShortcut({ key: 's', ctrlKey: true, metaKey: false }), true)
  assert.equal(isSaveShortcut({ key: 'S', ctrlKey: true, metaKey: false }), true)
  assert.equal(isSaveShortcut({ key: 's', ctrlKey: false, metaKey: true }), true)
})

test('does not steal browser save for other modifier combinations', () => {
  assert.equal(isSaveShortcut({ key: 's', ctrlKey: false, metaKey: false }), false)
  assert.equal(isSaveShortcut({ key: 's', ctrlKey: true, metaKey: false, shiftKey: true }), false)
  assert.equal(isSaveShortcut({ key: 's', ctrlKey: true, metaKey: false, altKey: true }), false)
  assert.equal(isSaveShortcut({ key: 'f', ctrlKey: true, metaKey: false }), false)
})

test('ignores composing and already handled keydowns', () => {
  assert.equal(isSaveShortcut({ key: 's', ctrlKey: true, metaKey: false, isComposing: true }), false)
  assert.equal(isSaveShortcut({ key: 's', ctrlKey: true, metaKey: false, defaultPrevented: true }), false)
})

test('invokes save only when the page save is enabled and no modal is covering it', () => {
  assert.equal(canInvokeDetailSave(true, false), true)
  assert.equal(canInvokeDetailSave(false, false), false)
  assert.equal(canInvokeDetailSave(true, true), false)
  assert.equal(canInvokeDetailSave(false, true), false)
})
