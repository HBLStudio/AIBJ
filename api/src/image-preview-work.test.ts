import assert from 'node:assert/strict'
import test from 'node:test'

const load = async () => {
  const module = await import(new URL('./image-preview-work.js', import.meta.url).href).catch(() => null)
  assert.equal(typeof module?.createImagePreviewWork, 'function')
  return module as typeof import('./image-preview-work.js')
}
function gate() {
  let release!: () => void
  const promise = new Promise<void>(resolve => { release = resolve })
  return { promise, release }
}

test('different image sources share both concurrency and retained byte limits', async () => {
  const { createImagePreviewWork } = await load()
  const work = createImagePreviewWork({ activeLimit: 2, queueLimit: 4, byteLimit: 100 })
  const blocked = gate()
  let started = 0
  const task = () => { started++; return blocked.promise.then(() => 'preview') }
  const first = work.run(30, task, 'original')
  const second = work.run(30, task, 'original')
  const queued = work.run(30, task, 'original')
  assert.equal(await work.run(30, task, 'original'), 'original')
  assert.equal(started, 2)
  assert.deepEqual(work.snapshot(), { active: 2, queued: 1, retainedBytes: 90 })
  blocked.release()
  assert.deepEqual(await Promise.all([first, second, queued]), ['preview', 'preview', 'preview'])
  assert.deepEqual(work.snapshot(), { active: 0, queued: 0, retainedBytes: 0 })
})

test('a disconnected queued request releases its bytes and never starts conversion', async () => {
  const { createImagePreviewWork } = await load()
  const work = createImagePreviewWork({ activeLimit: 1, queueLimit: 2, byteLimit: 100 })
  const blocked = gate()
  const active = work.run(30, () => blocked.promise.then(() => 'first'), 'original')
  const signal = new AbortController()
  let started = false
  const queued = work.run(60, async () => { started = true; return 'bad' }, 'original', signal.signal)
  signal.abort()
  assert.equal(await queued, 'original')
  assert.equal(started, false)
  assert.deepEqual(work.snapshot(), { active: 1, queued: 0, retainedBytes: 30 })
  const next = work.run(60, async () => 'next', 'original')
  blocked.release()
  assert.equal(await active, 'first')
  assert.equal(await next, 'next')
  assert.deepEqual(work.snapshot(), { active: 0, queued: 0, retainedBytes: 0 })
})

test('queue overflow, already aborted requests and failed conversions return slots correctly', async () => {
  const { createImagePreviewWork } = await load()
  const work = createImagePreviewWork({ activeLimit: 1, queueLimit: 1, byteLimit: 100 })
  const blocked = gate()
  const first = work.run(10, () => blocked.promise.then(() => { throw new Error('failed') }), 'original')
  const queued = work.run(10, async () => 'queued', 'original')
  assert.equal(await work.run(10, async () => 'bad', 'original'), 'original')
  const aborted = new AbortController()
  aborted.abort()
  assert.equal(await work.run(1, async () => 'bad', 'original', aborted.signal), 'original')
  blocked.release()
  await assert.rejects(first, /failed/)
  assert.equal(await queued, 'queued')
  assert.equal(await work.run(100, async () => 'all budget', 'original'), 'all budget')
  assert.deepEqual(work.snapshot(), { active: 0, queued: 0, retainedBytes: 0 })
})
