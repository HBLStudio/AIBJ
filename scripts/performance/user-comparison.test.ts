import assert from 'node:assert/strict'
import test from 'node:test'
import { compareTimings } from './user-comparison.js'

function report(p50Ms: number, width = 900) {
  return { schemaVersion: 1, ok: true, settings: { width }, scenarios: [{ name: 'openLargeList', timing: { count: 7, p50Ms } }] }
}

test('flags a slowdown only when both the absolute and relative limits are reached', () => {
  assert.deepEqual(compareTimings(report(250), report(300)), [
    { name: 'openLargeList', deltaMs: 50, changePercent: 20, slower: true },
  ])
  assert.equal(compareTimings(report(100), report(149))[0]?.slower, false)
  assert.equal(compareTimings(report(400), report(460))[0]?.slower, false)
  assert.equal(compareTimings(report(500), report(450))[0]?.changePercent, -10)
})

test('refuses incompatible samples and missing or invalid timing evidence', () => {
  assert.throws(() => compareTimings(report(250, 1440), report(300)))
  assert.throws(() => compareTimings({ ...report(250), ok: false }, report(300)))
  assert.throws(() => compareTimings({ ...report(250), scenarios: [] }, report(300)))
  assert.throws(() => compareTimings(report(0), report(300)))
})
