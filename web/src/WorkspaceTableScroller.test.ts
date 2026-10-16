import assert from 'node:assert/strict'
import test from 'node:test'
import { workspaceTableOverflowsX } from './WorkspaceTableScroller'

test('workspaceTableOverflowsX ignores sub-pixel equality', () => {
  assert.equal(workspaceTableOverflowsX(1200, 1200), false)
  assert.equal(workspaceTableOverflowsX(1201, 1200), false)
  assert.equal(workspaceTableOverflowsX(1240, 1200), true)
})
