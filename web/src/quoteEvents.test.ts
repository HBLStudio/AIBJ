import assert from 'node:assert/strict'
import test from 'node:test'
import { connectQuoteEventStream } from './quoteEvents'

class FakeEventSource extends EventTarget {
  static instances: FakeEventSource[] = []
  closed = false
  constructor(readonly url: string) {
    super()
    FakeEventSource.instances.push(this)
  }
  close() { this.closed = true }
  send(name: string) { this.dispatchEvent(new MessageEvent(name, { data: '{}' })) }
}

test('shares one stream while independently subscribing and disposing event handlers', (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'EventSource')
  Object.defineProperty(globalThis, 'EventSource', { configurable: true, value: FakeEventSource })
  FakeEventSource.instances = []
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'EventSource', original)
    else Reflect.deleteProperty(globalThis, 'EventSource')
  })
  let updates = 0
  let recognition = 0
  const statuses: unknown[] = []
  const closeList = connectQuoteEventStream({ url: '/shared-events', onUpdate: () => updates++, onStatus: (status) => statuses.push(status) })
  const closeModal = connectQuoteEventStream({
    url: '/shared-events', onUpdate: () => undefined,
    extraEvents: { 'pre_recognition.updated': () => recognition++ },
  })
  t.after(closeList)
  t.after(closeModal)
  assert.equal(FakeEventSource.instances.length, 1)
  const source = FakeEventSource.instances[0]
  source.send('open')
  source.send('quote.updated')
  source.send('pre_recognition.updated')
  assert.equal(updates, 1)
  assert.equal(recognition, 1)
  assert.deepEqual(statuses, ['connected'])
  closeModal()
  source.send('pre_recognition.updated')
  source.send('quote.updated')
  assert.equal(recognition, 1)
  assert.equal(updates, 2)
  assert.equal(source.closed, false)
  closeList()
  assert.equal(source.closed, true)
})

test('reconnects once per URL and cancels the retry after the last subscriber leaves', (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'EventSource')
  Object.defineProperty(globalThis, 'EventSource', { configurable: true, value: FakeEventSource })
  FakeEventSource.instances = []
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'EventSource', original)
    else Reflect.deleteProperty(globalThis, 'EventSource')
  })
  let recovered = 0
  const closeA = connectQuoteEventStream({ url: '/retry-events', onUpdate: () => undefined, onReconnect: () => recovered++ })
  const closeB = connectQuoteEventStream({ url: '/retry-events', onUpdate: () => undefined, onReconnect: () => recovered++ })
  t.after(closeA)
  t.after(closeB)
  FakeEventSource.instances[0].send('open')
  FakeEventSource.instances[0].send('error')
  t.mock.timers.tick(1_000)
  assert.equal(FakeEventSource.instances.length, 2)
  FakeEventSource.instances[1].send('open')
  assert.equal(recovered, 2)
  FakeEventSource.instances[1].send('error')
  closeA()
  closeB()
  t.mock.timers.tick(30_000)
  assert.equal(FakeEventSource.instances.length, 2)
})
