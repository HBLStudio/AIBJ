import assert from 'node:assert/strict'
import test from 'node:test'
import { createBrowserResourceTimings, resourceTimingSample } from './browserResourceTiming'

function resource(overrides: Partial<PerformanceResourceTiming> = {}) {
  return {
    entryType: 'resource', name: 'https://example.test/api/attachments/private-person?token=secret#cookie',
    initiatorType: 'img', startTime: 10, requestStart: 30, responseStart: 80, responseEnd: 100, duration: 90,
    ...overrides,
  } as PerformanceResourceTiming
}

test('resource timings keep only a resource category and measured waiting/download/total durations', () => {
  const sample = resourceTimingSample(resource())
  assert.deepEqual(sample, { category: 'image', waitingMs: 70, downloadMs: 20, totalMs: 90 })
  assert.doesNotMatch(JSON.stringify(sample), /private-person|token|secret|https|cookie/)
  assert.equal(resourceTimingSample(resource({ initiatorType: 'fetch' }))?.category, 'request')
})

test('restricted timing fields remain unavailable rather than invented zero waiting and download', () => {
  assert.deepEqual(resourceTimingSample(resource({ requestStart: 0, responseStart: 0 })), {
    category: 'image', waitingMs: null, downloadMs: null, totalMs: 90,
  })
  assert.equal(resourceTimingSample(resource({ duration: NaN })), null)
  assert.equal(resourceTimingSample(resource({ duration: -1 })), null)
  assert.equal(resourceTimingSample(resource({ initiatorType: 'script', name: 'data:secret' })), null)
})

test('initiator categories do not claim a link or stylesheet subresource is a particular MIME type', () => {
  assert.equal(resourceTimingSample(resource({ initiatorType: 'link' }))?.category, 'link')
  assert.equal(resourceTimingSample(resource({ initiatorType: 'css' }))?.category, 'css')
})

test('out-of-order or non-finite request timestamps do not produce plausible-looking segments', () => {
  for (const requestStart of [Infinity, 90, 5]) {
    const sample = resourceTimingSample(resource({ requestStart }))
    assert.equal(sample?.waitingMs, null)
    assert.equal(sample?.downloadMs, null)
    assert.equal(sample?.totalMs, 90)
  }
})

test('timing storage is bounded, returns copies, and can be cleared', () => {
  const timings = createBrowserResourceTimings(3)
  for (let index = 0; index < 6; index++) timings.record(resource({ duration: index }))
  const snapshot = timings.snapshot()
  assert.deepEqual(snapshot.samples.map(sample => sample.totalMs), [3, 4, 5])
  assert.match(snapshot.measurementBoundary, /解码/)
  snapshot.samples[0].totalMs = 999
  assert.equal(timings.snapshot().samples[0].totalMs, 3)
  timings.clear()
  assert.deepEqual(timings.snapshot().samples, [])
})

test('observer initialization is idempotent, bounded and tolerates unsupported browsers', () => {
  const timings = createBrowserResourceTimings(3)
  let receives!: PerformanceObserverCallback
  let observed: PerformanceObserverInit | undefined
  let constructions = 0
  class Observer {
    constructor(callback: PerformanceObserverCallback) { receives = callback; constructions++ }
    observe(options: PerformanceObserverInit) { observed = options }
    disconnect() {}
  }
  const ObserverType = Observer as unknown as typeof PerformanceObserver
  timings.install(ObserverType)
  timings.install(ObserverType)
  assert.equal(constructions, 1)
  assert.deepEqual(observed, { type: 'resource', buffered: true })
  receives({ getEntries: () => [resource()] } as unknown as PerformanceObserverEntryList, {} as PerformanceObserver)
  assert.equal(timings.snapshot().samples.length, 1)
  assert.doesNotThrow(() => createBrowserResourceTimings().install(undefined))
})
