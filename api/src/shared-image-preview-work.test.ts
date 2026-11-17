import assert from 'node:assert/strict'
import test from 'node:test'
import { createSharedImagePreviewWork } from './shared-image-preview-work.js'
import { createImagePreviewWork } from './image-preview-work.js'

function gate<T>() {
  let release!: (value: T) => void
  const promise = new Promise<T>(resolve => { release = resolve })
  return { promise, release }
}
const turn = () => new Promise<void>(resolve => setImmediate(resolve))

test('lazy keys are evaluated once after admission and never for excess references or bytes', async () => {
  const work = createSharedImagePreviewWork<string>({ referenceLimit: 2, byteLimit: 100 })
  const blocked = gate<string>()
  let acceptedKeys = 0, rejectedKeys = 0
  const owner = work.run(() => { acceptedKeys++; return 'same' }, 30, () => blocked.promise)
  const joined = work.run('same', 60, async () => 'must share')
  try {
    assert.equal(acceptedKeys, 1)
    assert.equal((await work.run(() => { rejectedKeys++; return 'over-count' }, 1, async () => 'bad')).value, null)
    assert.equal(rejectedKeys, 0, 'reference overflow must not compute the key')
  } finally {
    blocked.release('preview')
    await Promise.allSettled([owner, joined])
  }
  assert.deepEqual(await joined, { value: 'preview', joined: true })
  assert.equal((await work.run(() => { rejectedKeys++; return 'over-bytes' }, 101, async () => 'bad')).value, null)
  assert.equal(rejectedKeys, 0, 'byte overflow must not compute the key')
  assert.deepEqual(work.snapshot(), { references: 0, retainedBytes: 0, tasks: 0, waiters: 0 })
})

test('a canceled joiner releases its exact bytes and reference without retaining a completion waiter', async () => {
  const work = createSharedImagePreviewWork<string>({ referenceLimit: 3, byteLimit: 100 })
  const blocked = gate<string>(), canceled = new AbortController()
  const owner = work.run('one', 30, () => blocked.promise)
  const joined = work.run('one', 60, async () => { throw Error('must share owner task') }, canceled.signal)
  assert.deepEqual(work.snapshot(), { references: 2, retainedBytes: 90, tasks: 1, waiters: 2 })
  canceled.abort()
  assert.deepEqual(await joined, { value: null, joined: true })
  assert.deepEqual(work.snapshot(), { references: 1, retainedBytes: 30, tasks: 1, waiters: 1 })
  const other = work.run('two', 70, () => blocked.promise)
  assert.deepEqual(work.snapshot(), { references: 2, retainedBytes: 100, tasks: 2, waiters: 2 })
  assert.equal((await work.run('three', 1, async () => 'bad')).value, null)
  blocked.release('preview')
  assert.equal((await owner).value, 'preview')
  assert.equal((await other).value, 'preview')
  assert.deepEqual(work.snapshot(), { references: 0, retainedBytes: 0, tasks: 0, waiters: 0 })
})

test('the owner may disconnect while its source reservation survives until the online joiner finishes', async () => {
  const work = createSharedImagePreviewWork<string>({ byteLimit: 100 })
  const blocked = gate<string>(), canceled = new AbortController()
  let sharedSignal!: AbortSignal
  const owner = work.run('same', 30, signal => { sharedSignal = signal; return blocked.promise }, canceled.signal)
  const joined = work.run('same', 30, async () => 'incorrect')
  await turn()
  canceled.abort()
  assert.equal((await owner).value, null)
  assert.equal(sharedSignal.aborted, false)
  assert.deepEqual(work.snapshot(), { references: 2, retainedBytes: 60, tasks: 1, waiters: 1 })
  blocked.release('preview')
  assert.deepEqual(await joined, { value: 'preview', joined: true })
  assert.deepEqual(work.snapshot(), { references: 0, retainedBytes: 0, tasks: 0, waiters: 0 })
})

test('all waiters leaving aborts queued conversion but retains an active CPU slot and owner bytes until real completion', async () => {
  const work = createSharedImagePreviewWork<string>()
  const cpu = createImagePreviewWork({ activeLimit: 1, queueLimit: 1, byteLimit: 100 })
  const blocked = gate<string>(), firstAbort = new AbortController(), joinedAbort = new AbortController()
  let runningSignal!: AbortSignal
  const first = work.run('running', 30, signal => {
    runningSignal = signal
    return cpu.run(30, () => blocked.promise, 'original', signal)
  }, firstAbort.signal)
  const joined = work.run('running', 20, async () => 'bad', joinedAbort.signal)
  await turn()
  firstAbort.abort(); joinedAbort.abort()
  assert.equal((await first).value, null)
  assert.equal((await joined).value, null)
  assert.equal(runningSignal.aborted, true)
  assert.deepEqual(cpu.snapshot(), { active: 1, queued: 0, retainedBytes: 30 })
  assert.deepEqual(work.snapshot(), { references: 1, retainedBytes: 30, tasks: 1, waiters: 0 })
  assert.equal((await work.run('running', 1, async () => 'must not join abandoned work')).value, null)
  const queuedAbort = new AbortController()
  let queuedStarted = false
  const queued = work.run('queued', 40, signal => cpu.run(40, async () => {
    queuedStarted = true
    return 'bad'
  }, 'original', signal), queuedAbort.signal)
  await turn()
  assert.deepEqual(cpu.snapshot(), { active: 1, queued: 1, retainedBytes: 70 })
  queuedAbort.abort()
  assert.equal((await queued).value, null)
  await turn()
  assert.equal(queuedStarted, false)
  assert.deepEqual(cpu.snapshot(), { active: 1, queued: 0, retainedBytes: 30 })
  assert.deepEqual(work.snapshot(), { references: 1, retainedBytes: 30, tasks: 1, waiters: 0 })
  blocked.release('discarded')
  await turn()
  assert.deepEqual(cpu.snapshot(), { active: 0, queued: 0, retainedBytes: 0 })
  assert.deepEqual(work.snapshot(), { references: 0, retainedBytes: 0, tasks: 0, waiters: 0 })
})

test('pre-start cancellation and task exceptions return every reservation exactly once', async () => {
  const work = createSharedImagePreviewWork<string>()
  const canceled = new AbortController()
  let started = false
  const pending = work.run('cancel', 20, async () => { started = true; return 'bad' }, canceled.signal)
  canceled.abort()
  assert.equal((await pending).value, null)
  await turn()
  assert.equal(started, false)
  assert.equal((await work.run('throw', 20, async () => { throw Error('failure') })).value, null)
  assert.deepEqual(work.snapshot(), { references: 0, retainedBytes: 0, tasks: 0, waiters: 0 })
})
