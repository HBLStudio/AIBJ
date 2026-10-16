import test from 'node:test'
import assert from 'node:assert/strict'
import { mapWithConcurrency } from './async-map.js'

test('mapWithConcurrency preserves order while enforcing the active worker limit', async () => {
  let active = 0
  let maxActive = 0
  const result = await mapWithConcurrency([1, 2, 3, 4, 5, 6], 2, async (value) => {
    active += 1
    maxActive = Math.max(maxActive, active)
    await new Promise((resolve) => setTimeout(resolve, value === 1 ? 15 : 2))
    active -= 1
    return value * 10
  })

  assert.deepEqual(result, [10, 20, 30, 40, 50, 60])
  assert.equal(maxActive, 2)
  assert.equal(active, 0)
})

test('mapWithConcurrency rejects an invalid limit before starting work', async () => {
  let called = false
  await assert.rejects(
    mapWithConcurrency([1], 0, async () => {
      called = true
      return 1
    }),
    /concurrency_limit_invalid/,
  )
  assert.equal(called, false)
})
