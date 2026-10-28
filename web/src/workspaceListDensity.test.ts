import assert from 'node:assert/strict'
import test from 'node:test'
import { workspaceListRowHeight, workspaceListRowHeightClass, workspaceListTextLineCount } from './workspaceListDensity'

test('workspace list density maps to stable row heights', () => {
  assert.equal(workspaceListRowHeight('compact'), 64)
  assert.equal(workspaceListRowHeight('standard'), 80)
  assert.equal(workspaceListRowHeight('comfortable'), 120)
  assert.equal(workspaceListRowHeightClass(64), 'h-[64px]')
  assert.equal(workspaceListRowHeightClass(80), 'h-[80px]')
  assert.equal(workspaceListRowHeightClass(120), 'h-[120px]')
})

test('workspace list text lines use the height available inside the row', () => {
  assert.equal(workspaceListTextLineCount(workspaceListRowHeight('compact')), 2)
  assert.equal(workspaceListTextLineCount(workspaceListRowHeight('standard')), 3)
  assert.equal(workspaceListTextLineCount(workspaceListRowHeight('comfortable')), 5)
})
