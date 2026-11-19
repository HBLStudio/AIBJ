import assert from 'node:assert/strict'
import test from 'node:test'
import {
  parseWorkspaceFilterInteractionMode,
  readWorkspaceFilterInteractionMode,
  setWorkspaceFilterInteractionMode,
  type WorkspaceFilterInteractionMode,
} from './workspaceFilterMode'

test('uses multidimensional table mode as the safe default', () => {
  assert.equal(parseWorkspaceFilterInteractionMode(null), 'multidimensional')
  assert.equal(parseWorkspaceFilterInteractionMode('unknown'), 'multidimensional')
})

test('keeps the existing preference key and retains the choice when storage fails', () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const writes: Array<[string, string]> = []
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    localStorage: { getItem: (key: string) => key === 'aibj.workspace.filter-interaction-mode.v1' ? 'header' : null,
      setItem: (key: string, value: string) => writes.push([key, value]) },
  } })
  try {
    assert.equal(readWorkspaceFilterInteractionMode(), 'header')
    setWorkspaceFilterInteractionMode('multidimensional')
    assert.deepEqual(writes, [['aibj.workspace.filter-interaction-mode.v1', 'multidimensional']])
    Object.defineProperty(globalThis, 'window', { configurable: true, value: {
      localStorage: { setItem: () => { throw new Error('storage unavailable') } },
    } })
    setWorkspaceFilterInteractionMode('header')
    assert.equal(readWorkspaceFilterInteractionMode(), 'header')
  } finally {
    setWorkspaceFilterInteractionMode('multidimensional')
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})

test('keeps the explicit header mode preference', () => {
  const modes: WorkspaceFilterInteractionMode[] = ['header', 'multidimensional']
  assert.equal(parseWorkspaceFilterInteractionMode(modes[0]), 'header')
  assert.equal(parseWorkspaceFilterInteractionMode(modes[1]), 'multidimensional')
})
