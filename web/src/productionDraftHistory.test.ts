import assert from 'node:assert/strict'
import test from 'node:test'
import { ProductionDraftHistory, productionDraftSnapshot } from './productionDraftHistory'
import type { ProductionCellDraft } from './useProductionTableEditing'

const draft = (value: string) => ({ value, original: '100', status: 'editing' }) as ProductionCellDraft

test('a rectangle is one reversible operation and redo restores every field', () => {
  const history = new ProductionDraftHistory()
  history.record({}, { a: draft('11'), b: draft('22') })
  assert.deepEqual(history.undo(), {})
  assert.equal(history.canRedo, true)
  assert.deepEqual(Object.values(history.redo()!).map((item) => item.value), ['11', '22'])
})

test('opening an unchanged editor does not create history and new work discards redo', () => {
  const history = new ProductionDraftHistory()
  history.record({}, { a: draft('100') })
  assert.equal(history.canUndo, false)
  history.record({}, { a: draft('11') })
  history.undo()
  history.record({}, { a: draft('33') })
  assert.equal(history.canRedo, false)
  history.clear()
  assert.equal(history.canUndo, false)
  assert.equal(history.redo(), null)
})

test('snapshots never restore an active editor, error, or saving state', () => {
  const source = { a: { ...draft('22'), status: 'saving', error: 'old' } as ProductionCellDraft }
  const snapshot = productionDraftSnapshot(source)
  assert.equal(snapshot.a!.status, 'pending')
  assert.equal(snapshot.a!.error, undefined)
  assert.equal(source.a.status, 'saving')
})

test('history retains only fifty operations', () => {
  const history = new ProductionDraftHistory()
  for (let index = 0; index < 60; index++) history.record({ a: draft(String(index)) }, { a: draft(String(index + 1)) })
  let count = 0
  while (history.undo()) count++
  assert.equal(count, 50)
})
