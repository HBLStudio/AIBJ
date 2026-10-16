import assert from 'node:assert/strict'
import test from 'node:test'
import { createRecordSaveTracker, type RecordSaveState } from './recordSaveTracker'

test('an earlier response cannot clear another row or bulk save in flight', () => {
  let state: RecordSaveState = { recordIds: new Set(), bulkCount: 0 }
  const tracker = createRecordSaveTracker((next) => { state = next })
  const finishA = tracker.begin(['a'])
  const finishB = tracker.begin(['b', 'c'], true)
  assert.deepEqual([...state.recordIds], ['a', 'b', 'c'])
  finishA()
  assert.deepEqual([...state.recordIds], ['b', 'c'])
  assert.equal(state.bulkCount, 1)
  const finishD = tracker.begin(['d'], true)
  finishB()
  assert.deepEqual([...state.recordIds], ['d'])
  assert.equal(state.bulkCount, 1)
  finishB()
  assert.equal(state.bulkCount, 1)
  finishD()
  assert.equal(state.recordIds.size, 0)
  assert.equal(state.bulkCount, 0)
})

test('rejects overlapping saves before issuing conflicting writes to the same version', () => {
  const tracker = createRecordSaveTracker(() => undefined)
  const finish = tracker.begin(['a'])
  assert.throws(() => tracker.begin(['b', 'a'], true), /reference_save_in_progress/)
  const finishB = tracker.begin(['b'])
  finish()
  tracker.begin(['a'])()
  finishB()
})
