import assert from 'node:assert/strict'
import test from 'node:test'
import { isUnsavedReloadShortcut } from './unsavedChangesShortcut'

type KeyEvent = Parameters<typeof isUnsavedReloadShortcut>[0]
const event = (overrides: Partial<KeyEvent>): KeyEvent => ({ key: 'r', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, defaultPrevented: false, ...overrides })

test('normal refresh shortcuts can use the application confirmation', () => {
  assert.equal(isUnsavedReloadShortcut(event({ key: 'F5' })), true)
  assert.equal(isUnsavedReloadShortcut(event({ ctrlKey: true })), true)
  assert.equal(isUnsavedReloadShortcut(event({ key: 'R', metaKey: true })), true)
})

test('ordinary typing and unrelated shortcuts are not intercepted', () => {
  for (const key of ['r', 'Enter', 'Escape', 'F4']) assert.equal(isUnsavedReloadShortcut(event({ key })), false)
  assert.equal(isUnsavedReloadShortcut(event({ key: 's', ctrlKey: true })), false)
})

test('hard refresh retains the browser native behavior and data-loss fallback', () => {
  assert.equal(isUnsavedReloadShortcut(event({ ctrlKey: true, shiftKey: true })), false)
  assert.equal(isUnsavedReloadShortcut(event({ key: 'F5', ctrlKey: true })), false)
  assert.equal(isUnsavedReloadShortcut(event({ key: 'F5', shiftKey: true })), false)
})

test('already handled or alternate system shortcuts are left alone', () => {
  assert.equal(isUnsavedReloadShortcut(event({ ctrlKey: true, defaultPrevented: true })), false)
  assert.equal(isUnsavedReloadShortcut(event({ ctrlKey: true, altKey: true })), false)
})
