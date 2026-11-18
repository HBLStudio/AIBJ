import assert from 'node:assert/strict'
import test from 'node:test'
import { createRuntimeTelemetry, shouldMeasureRequest } from './runtime-telemetry.js'
import { heartbeatCheck, watcherCheck } from './system-monitoring-files.js'

test('request monitoring excludes its own traffic and long-lived streams', () => {
  assert.equal(shouldMeasureRequest('/api/quotes?secret=value'), true)
  assert.equal(shouldMeasureRequest('/api/admin/system-monitoring'), false)
  assert.equal(shouldMeasureRequest('/api/quotes/events?scope=test'), false)
  assert.equal(shouldMeasureRequest('/healthz'), false)
})

test('HTTP counts remain exact with bounded latency samples and expired observations disappear', () => {
  let now = 1_000_000
  const telemetry = createRuntimeTelemetry(() => now, false)
  try {
    for (let index = 0; index < 2200; index++) telemetry.recordResponse(index % 2 ? 10 : 50, index < 20 ? 500 : 200)
    telemetry.recordResponse(0, 404)
    telemetry.recordResponse(Number.NaN, 200)
    now += 1000
    const snapshot = telemetry.snapshot()
    assert.equal(snapshot.http.count, 2201)
    assert.equal(snapshot.http.errors5xx, 20)
    assert.equal(snapshot.http.errors4xx, 1)
    assert.equal(snapshot.http.latencySampleCount, 2000)
    assert.equal(snapshot.http.p95Ms, 50)
    assert.ok(snapshot.http.averageMs! < 31)
    now += 300_001
    assert.equal(telemetry.snapshot().http.count, 0)
    assert.equal(telemetry.snapshot().http.p95Ms, null)
  } finally { telemetry.close() }
})

test('history is capped at ninety points and a fifteen-minute time window', () => {
  let now = 1_000_000
  const telemetry = createRuntimeTelemetry(() => now, false)
  try {
    for (let index = 0; index < 120; index++) { now += 10_000; telemetry.snapshot() }
    assert.equal(telemetry.snapshot().history.length, 90)
    now += 16 * 60_000
    assert.equal(telemetry.snapshot().history.length, 1)
  } finally { telemetry.close() }
})

test('an immediate read keeps the last meaningful CPU measurement', () => {
  let now = 1_000_000
  const telemetry = createRuntimeTelemetry(() => now, false)
  try {
    now += 10_000
    const first = telemetry.snapshot()
    const second = telemetry.snapshot()
    assert.equal(second.process.cpuPercent, first.process.cpuPercent)
    assert.equal(second.host.cpuPercent, first.host.cpuPercent)
  } finally { telemetry.close() }
})

test('a background tick preserves an observed task point, but an explicit unavailable reading clears it', () => {
  let now = 1_000_000
  const telemetry = createRuntimeTelemetry(() => now, false)
  try {
    telemetry.snapshot(0, 0, 7)
    now += 1000
    assert.equal(telemetry.snapshot().history.at(-1)?.queueActive, 7)
    assert.equal(telemetry.snapshot(0, 0, null).history.at(-1)?.queueActive, null)
  } finally { telemetry.close() }
})

test('heartbeat checks distinguish a fresh matching process, old data and an incorrect owner', () => {
  assert.equal(heartbeatCheck(123, '123', 10).state, 'ok')
  assert.equal(heartbeatCheck(123, '123', 50).state, 'problem')
  assert.equal(heartbeatCheck(123, '456', 1).state, 'problem')
  assert.equal(heartbeatCheck(123, '123', -60).state, 'unknown')
  assert.equal(watcherCheck({ status: 'healthy', consecutiveFailures: 0, releaseId: 'one', updatedAt: new Date(0).toISOString() }, 'one', 10_000).state, 'ok')
  assert.equal(watcherCheck({ status: 'healthy', consecutiveFailures: 0, releaseId: 'two', updatedAt: new Date(0).toISOString() }, 'one', 10_000).state, 'problem')
  assert.equal(watcherCheck({ status: 'healthy', consecutiveFailures: 0, releaseId: 'one', updatedAt: new Date(0).toISOString() }, 'one', 130_000).state, 'problem')
})
