import assert from 'node:assert/strict'
import test from 'node:test'
import {
  parseWorkspaceFilterInteractionMode,
  type WorkspaceFilterInteractionMode,
} from './workspaceFilterMode'

test('uses multidimensional table mode as the safe default', () => {
  assert.equal(parseWorkspaceFilterInteractionMode(null), 'multidimensional')
  assert.equal(parseWorkspaceFilterInteractionMode('unknown'), 'multidimensional')
})

test('keeps the explicit header mode preference', () => {
  const modes: WorkspaceFilterInteractionMode[] = ['header', 'multidimensional']
  assert.equal(parseWorkspaceFilterInteractionMode(modes[0]), 'header')
  assert.equal(parseWorkspaceFilterInteractionMode(modes[1]), 'multidimensional')
})
