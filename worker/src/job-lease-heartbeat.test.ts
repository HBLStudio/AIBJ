import assert from 'node:assert/strict'
import test from 'node:test'
import { startJobLeaseHeartbeat } from './job-lease-heartbeat.js'

const flush = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve() }

test('slow lease renewals do not overlap and stopping during renewal cancels future work', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const pending = Promise.withResolvers<boolean>()
  let calls = 0
  const stop = startJobLeaseHeartbeat(3_000, () => { calls += 1; return pending.promise }, () => {}, () => {})
  t.mock.timers.tick(1_000)
  t.mock.timers.tick(10_000)
  assert.equal(calls, 1)
  stop()
  pending.resolve(true)
  await flush()
  t.mock.timers.tick(10_000)
  assert.equal(calls, 1)
})

test('transient renewal errors retry once per interval while lost ownership stops renewal', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let calls = 0
  let errors = 0
  let lost = 0
  startJobLeaseHeartbeat(3_000, async () => {
    calls += 1
    if (calls === 1) throw new Error('database unavailable')
    return false
  }, () => { errors += 1 }, () => { lost += 1 })
  t.mock.timers.tick(1_000)
  await flush()
  assert.equal(errors, 1)
  t.mock.timers.tick(1_000)
  await flush()
  assert.equal(lost, 1)
  t.mock.timers.tick(10_000)
  assert.equal(calls, 2)
})
