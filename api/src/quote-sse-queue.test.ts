import assert from 'node:assert/strict'
import test from 'node:test'
import { createAsyncTaskLimiter, createCoalescingEventQueue } from './quote-sse-queue.js'

function nextTurn() {
  return new Promise<void>((resolve) => setImmediate(resolve))
}

test('coalesces repeated events by key and keeps the newest event', async () => {
  const started: string[] = []
  let releaseFirst!: () => void
  const firstFinished = new Promise<void>((resolve) => { releaseFirst = resolve })
  let resolveDone!: () => void
  const done = new Promise<void>((resolve) => { resolveDone = resolve })
  const queue = createCoalescingEventQueue(
    (event: { key: string }) => event.key,
    async (event: { key: string; value: number }) => {
      started.push(`${event.key}:${event.value}`)
      if (event.value === 1) await firstFinished
      if (started.length === 2) resolveDone()
    },
  )

  queue.enqueue({ key: 'quote-1', value: 1 })
  queue.enqueue({ key: 'quote-1', value: 2 })
  queue.enqueue({ key: 'quote-1', value: 3 })
  assert.deepEqual(started, ['quote-1:1'])

  releaseFirst()
  await done
  assert.deepEqual(started, ['quote-1:1', 'quote-1:3'])
  queue.stop()
})

test('serializes different keys on one connection', async () => {
  const started: string[] = []
  let releaseFirst!: () => void
  const firstFinished = new Promise<void>((resolve) => { releaseFirst = resolve })
  let resolveDone!: () => void
  const done = new Promise<void>((resolve) => { resolveDone = resolve })
  const queue = createCoalescingEventQueue(
    (event: { key: string }) => event.key,
    async (event: { key: string }) => {
      started.push(event.key)
      if (event.key === 'quote-1') await firstFinished
      if (started.length === 2) resolveDone()
    },
  )

  queue.enqueue({ key: 'quote-1' })
  queue.enqueue({ key: 'quote-2' })
  assert.deepEqual(started, ['quote-1'])

  releaseFirst()
  await done
  assert.deepEqual(started, ['quote-1', 'quote-2'])
  queue.stop()
})

test('stops queued work without starting it', async () => {
  const started: string[] = []
  let releaseFirst!: () => void
  const firstFinished = new Promise<void>((resolve) => { releaseFirst = resolve })
  const queue = createCoalescingEventQueue(
    (event: { key: string }) => event.key,
    async (event: { key: string }) => {
      started.push(event.key)
      if (event.key === 'quote-1') await firstFinished
    },
  )

  queue.enqueue({ key: 'quote-1' })
  queue.enqueue({ key: 'quote-2' })
  queue.stop()
  releaseFirst()
  await nextTurn()

  assert.deepEqual(started, ['quote-1'])
})

test('limits shared asynchronous tasks and releases a slot after rejection', async () => {
  const limiter = createAsyncTaskLimiter(2)
  let active = 0
  let maxActive = 0
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })

  const first = limiter.run(async () => {
    active += 1
    maxActive = Math.max(maxActive, active)
    await gate
    active -= 1
    throw new Error('first_failed')
  })
  const second = limiter.run(async () => {
    active += 1
    maxActive = Math.max(maxActive, active)
    await gate
    active -= 1
    return 'second_done'
  })
  const third = limiter.run(async () => {
    active += 1
    maxActive = Math.max(maxActive, active)
    active -= 1
    return 'third_done'
  })

  await nextTurn()
  assert.equal(maxActive, 2)
  release()
  const results = await Promise.allSettled([first, second, third])
  assert.equal(results[0]?.status, 'rejected')
  assert.equal(results[1]?.status, 'fulfilled')
  assert.equal(results[2]?.status, 'fulfilled')
  assert.equal(active, 0)
  assert.equal(maxActive, 2)
})
