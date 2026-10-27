import assert from 'node:assert/strict'
import test from 'node:test'
import { workspaceListRowHeight, workspaceListRowHeightClass } from './workspaceListDensity'

test('workspace list density maps to stable row heights', () => {
  assert.equal(workspaceListRowHeight('compact'), 64)
  assert.equal(workspaceListRowHeight('standard'), 80)
  assert.equal(workspaceListRowHeight('comfortable'), 96)
  assert.equal(workspaceListRowHeightClass(64), 'h-[64px]')
  assert.equal(workspaceListRowHeightClass(80), 'h-[80px]')
  assert.equal(workspaceListRowHeightClass(96), 'h-[96px]')
})
