import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError, RequestTimeoutError } from './apiClient'
import { createLaborListRequest } from './laborListRequest'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

for (const status of [401, 403]) {
  test(`${status} clears successful data and selection; an older read cannot restore either`, async () => {
    let records = ['old'], selected = ['old'], resets = 0
    const failures: unknown[] = []
    const request = createLaborListRequest<string[]>({
      success: value => { records = value },
      denied: () => { records = []; selected = []; resets++ },
      failure: reason => { failures.push(reason) },
    })
    const old = deferred<string[]>(), denial = deferred<string[]>()
    const first = request.load(() => old.promise)
    const second = request.load(() => denial.promise)
    const reason = new ApiError('labor_workspace_forbidden', status, 'labor_workspace_forbidden', 'denied-request')
    denial.reject(reason)
    await second
    old.resolve(['late'])
    await first
    assert.deepEqual(records, [])
    assert.deepEqual(selected, [])
    assert.equal(resets, 1)
    assert.deepEqual(failures, [reason])
    await request.load(async () => ['restored'])
    assert.deepEqual(records, ['restored'])
  })
}

for (const reason of [new ApiError('service_unavailable', 503, 'service_unavailable', 'temporary-request'), new RequestTimeoutError('timeout-request')]) {
  test(`${reason.name}: temporary failure retains successful data and selection`, async () => {
    let records = ['old'], selected = ['old']
    const failures: unknown[] = []
    const request = createLaborListRequest<string[]>({
      success: value => { records = value },
      denied: () => { records = []; selected = [] },
      failure: value => { failures.push(value) },
    })
    await request.load(async () => { throw reason })
    assert.deepEqual(records, ['old'])
    assert.deepEqual(selected, ['old'])
    assert.deepEqual(failures, [reason])
  })
}

test('cancelled requests ignore late failures and successes even when transport ignores abort', async () => {
  const events: unknown[] = []
  const request = createLaborListRequest<string[]>({
    success: value => events.push(value), denied: () => events.push('denied'), failure: value => events.push(value),
  })
  const old = deferred<string[]>()
  let signal!: AbortSignal
  const pending = request.load(current => { signal = current; return old.promise })
  request.cancel()
  assert.equal(signal.aborted, true)
  old.reject(new ApiError('forbidden', 403, 'forbidden', null))
  await pending
  assert.deepEqual(events, [])
})

test('a stale denial cannot clear a newer successful result or report a false error', async () => {
  const events: unknown[] = []
  const request = createLaborListRequest<string[]>({
    success: value => events.push(value), denied: () => events.push('denied'), failure: value => events.push(value),
  })
  const old = deferred<string[]>()
  const first = request.load(() => old.promise)
  await request.load(async () => ['new'])
  old.reject(new ApiError('forbidden', 403, 'forbidden', null))
  await first
  assert.deepEqual(events, [['new']])
})

test('a query identity change suppresses success and denial before the next effect starts', async () => {
  for (const denied of [true, false]) {
    const events: unknown[] = []
    const request = createLaborListRequest<string[]>({
      success: value => events.push(value), denied: () => events.push('denied'), failure: value => events.push(value),
    })
    const pending = deferred<string[]>()
    let sameQuery = true
    const loading = request.load(() => pending.promise, () => sameQuery)
    sameQuery = false
    if (denied) pending.reject(new ApiError('forbidden', 403, 'forbidden', null))
    else pending.resolve(['old query'])
    await loading
    assert.deepEqual(events, [])
  }
})

for (const status of [401, 403]) {
  test(`selection ${status} revokes the list and cancels an older main read even if its transport ignores abort`, async () => {
    let records = ['old'], selected = ['old'], total = 12, candidates = ['old option'], resets = 0
    const failures: unknown[] = []
    const reader = createLaborListRequest<string[]>({
      success: value => { records = value; total = value.length; candidates = ['late option'] },
      denied: () => { records = []; selected = []; total = 0; candidates = []; resets++ },
      failure: reason => { failures.push(reason) },
    })
    const old = deferred<string[]>()
    let signal!: AbortSignal
    const pending = reader.load(current => { signal = current; return old.promise })
    const reason = new ApiError('labor_workspace_forbidden', status, 'labor_workspace_forbidden', `selection-${status}`)
    assert.equal(reader.denyAccess(reason), true)
    assert.equal(signal.aborted, true)
    old.resolve(['late'])
    await pending
    assert.deepEqual({ records, selected, total, candidates, resets }, { records: [], selected: [], total: 0, candidates: [], resets: 1 })
    assert.deepEqual(failures, [reason])
    await reader.load(async () => ['recovered'])
    assert.deepEqual(records, ['recovered'])
  })
}

test('selection 503 retains the successful list and selection without cancelling a main read', async () => {
  let records = ['old'], selected = ['old']
  const failures: unknown[] = []
  const reader = createLaborListRequest<string[]>({
    success: value => { records = value },
    denied: () => { records = []; selected = [] },
    failure: reason => { failures.push(reason) },
  })
  const old = deferred<string[]>()
  let signal!: AbortSignal
  const pending = reader.load(current => { signal = current; return old.promise })
  assert.equal(reader.denyAccess(new ApiError('service_unavailable', 503, 'service_unavailable', 'selection-503')), false)
  assert.equal(signal.aborted, false)
  assert.deepEqual({ records, selected, failures }, { records: ['old'], selected: ['old'], failures: [] })
  old.resolve(['refreshed'])
  await pending
  assert.deepEqual(records, ['refreshed'])
  assert.deepEqual(selected, ['old'])
})
