import assert from 'node:assert/strict'
import test from 'node:test'
import { isSafeAppPath, openAppRecord, openAppTab } from './openAppTab'

test('isSafeAppPath only allows same-origin relative paths', () => {
  assert.equal(isSafeAppPath('/quotes/rec-1'), true)
  assert.equal(isSafeAppPath('/labor-fee?status=报价处理'), true)
  assert.equal(isSafeAppPath('//evil.example'), false)
  assert.equal(isSafeAppPath('https://evil.example/quotes'), false)
  assert.equal(isSafeAppPath('\\quotes'), false)
  assert.equal(isSafeAppPath('quotes'), false)
})

function withFakeWindow(open: Window['open'], run: (assigned: { url: string }) => void) {
  const assigned = { url: '' }
  const previous = globalThis.window
  const fakeWindow = {
    open,
    location: { assign: (url: string) => { assigned.url = url } },
  } as unknown as Window & typeof globalThis
  Object.defineProperty(globalThis, 'window', { configurable: true, value: fakeWindow })
  try {
    run(assigned)
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', { configurable: true, value: previous })
    else Reflect.deleteProperty(globalThis, 'window')
  }
}

test('openAppTab opens a blank tab and clears opener', () => {
  const opened = { opener: {} as Window | null }
  withFakeWindow((() => opened) as unknown as Window['open'], (assigned) => {
    assert.equal(openAppTab('/quotes/rec-1'), true)
    assert.equal(opened.opener, null)
    assert.equal(assigned.url, '')
    assert.equal(openAppTab('https://evil.example/quotes'), false)
  })
})

test('openAppTab falls back to the current tab when the popup is blocked', () => {
  withFakeWindow((() => null) as unknown as Window['open'], (assigned) => {
    assert.equal(openAppTab('/labor-fee/rec-2'), false)
    assert.equal(assigned.url, '/labor-fee/rec-2')
  })
})

test('openAppRecord stays in the current tab when the setting is off', () => {
  const opened = { opener: {} as Window | null }
  withFakeWindow((() => opened) as unknown as Window['open'], (assigned) => {
    const navigated = { url: '' }
    assert.equal(openAppRecord('/quotes/rec-1', (to) => { navigated.url = to }, false), false)
    assert.equal(navigated.url, '/quotes/rec-1')
    assert.equal(assigned.url, '')
    assert.equal(opened.opener !== null, true)
    assert.equal(openAppRecord('https://evil.example/quotes', (to) => { navigated.url = to }, false), false)
    assert.equal(navigated.url, '/quotes/rec-1')
  })
})

test('openAppRecord opens a new tab when the setting is on', () => {
  const opened = { opener: {} as Window | null }
  withFakeWindow((() => opened) as unknown as Window['open'], (assigned) => {
    const navigated = { url: '' }
    assert.equal(openAppRecord('/quotes/rec-1', (to) => { navigated.url = to }, true), true)
    assert.equal(opened.opener, null)
    assert.equal(navigated.url, '')
    assert.equal(assigned.url, '')
  })
})
