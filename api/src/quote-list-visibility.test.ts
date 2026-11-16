import assert from 'node:assert/strict'
import test from 'node:test'
import { createQuoteSseVisibility } from './quote-sse-visibility.js'

test('an unknown hidden event only invalidates reads that actually return that record', () => {
  const visible = createQuoteSseVisibility()
  const affected = visible.beginRead()
  const unrelated = visible.beginRead()
  assert.equal(visible.forget({ localId: 'hidden-local', recordId: 'hidden-record' }), false)
  assert.equal(affected.finish([{ localId: 'hidden-local', recordId: 'hidden-record' }]), true)
  assert.equal(unrelated.finish([{ localId: 'safe-local', recordId: 'safe-record' }]), false)
  assert.equal(visible.forget({ recordId: 'hidden-record' }), false, 'a stale response must not remember a hidden row again')
  assert.equal(visible.forget({ recordId: 'safe-record' }), true)
})

test('failed or disconnected read cancellation prevents late registration and permits the next clean read', () => {
  const visible = createQuoteSseVisibility()
  const cancelled = visible.beginRead()
  visible.forget({ localId: 'local' })
  cancelled.cancel()
  assert.equal(cancelled.finish([{ localId: 'local', recordId: 'record' }]), false)
  assert.equal(visible.forget({ recordId: 'record' }), false)
  const next = visible.beginRead()
  assert.equal(next.finish([{ localId: 'local', recordId: 'record' }]), false)
  assert.equal(visible.forget({ recordId: 'record' }), true)
})

test('connection cleanup cancels all pending list completions without retaining aliases', () => {
  const visible = createQuoteSseVisibility()
  visible.remember({ localId: 'initial' })
  const reading = visible.beginRead()
  visible.forget({ recordId: 'hidden' })
  visible.clear()
  assert.equal(reading.finish([{ localId: 'late', recordId: 'hidden' }]), false)
  assert.equal(visible.forget({ localId: 'initial' }), false)
  assert.equal(visible.forget({ localId: 'late' }), false)
})
