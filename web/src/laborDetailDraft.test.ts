import assert from 'node:assert/strict'
import test from 'node:test'
import { laborDraftChanges } from './laborDetailDraft.js'

test('approved requirements-only editing excludes money and calculated gold values', () => {
  const original = { 生产要求: '0.03微米', 工费: '1', 金价: '500' }
  const draft = { 生产要求: '0.5微米', 工费: '2', 金价: '600' }
  assert.deepEqual(laborDraftChanges(draft, original, true), { 生产要求: '0.5微米' })
  assert.deepEqual(laborDraftChanges({ ...draft, 生产要求: '' }, original, true), { 生产要求: '' })
  assert.deepEqual(laborDraftChanges(original, original, true), {})
  assert.deepEqual(laborDraftChanges(draft, original), { 工费: '2', 金价: '600', 生产要求: '0.5微米' })
})
