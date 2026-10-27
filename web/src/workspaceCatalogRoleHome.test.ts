import assert from 'node:assert/strict'
import test from 'node:test'
import { roleHomeWorkspace, workspaceCatalog } from './workspaceCatalog'

test('role home opens the most relevant accessible workspace', () => {
  assert.equal(roleHomeWorkspace(['boss']), 'overview')
  assert.equal(roleHomeWorkspace(['sales']), 'quotation')
  assert.equal(roleHomeWorkspace(['order_follower']), 'production')
  assert.equal(roleHomeWorkspace(['purchaser']), 'contract')
  assert.equal(roleHomeWorkspace(['boss'], workspaceCatalog.filter((item) => item.id !== 'overview')), 'quotation')
})

test('role home does not invent a workspace when none are accessible', () => {
  assert.equal(roleHomeWorkspace([], []), undefined)
  assert.equal(roleHomeWorkspace(['sales'], []), undefined)
  assert.equal(roleHomeWorkspace([], workspaceCatalog.filter((item) => item.id === 'data')), 'data')
})
