import assert from 'node:assert/strict'
import test from 'node:test'
import { subscribeSupplierRosterChanges } from './supplierRosterEvents'

test('roster invalidation shares the event stream and unsubscribes on leaving the workspace', (t) => {
  class Source extends EventTarget {
    static instances: Source[] = []
    closed = false
    constructor(readonly url: string) { super(); Source.instances.push(this) }
    close() { this.closed = true }
  }
  const original = Object.getOwnPropertyDescriptor(globalThis, 'EventSource')
  Object.defineProperty(globalThis, 'EventSource', { configurable: true, value: Source })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'EventSource', original)
    else Reflect.deleteProperty(globalThis, 'EventSource')
  })
  let production = 0
  let contracts = 0
  const closeProduction = subscribeSupplierRosterChanges(() => production++)
  const closeContracts = subscribeSupplierRosterChanges(() => contracts++)
  t.after(closeProduction)
  t.after(closeContracts)
  assert.equal(Source.instances.length, 1)
  const source = Source.instances[0]!
  assert.equal(source.url, '/api/quotes/events')
  source.dispatchEvent(new MessageEvent('quote.updated', { data: '{}' }))
  assert.equal(production, 0)
  source.dispatchEvent(new MessageEvent('supplier_roster.updated', { data: '{}' }))
  assert.equal(production, 1)
  assert.equal(contracts, 1)
  closeProduction()
  source.dispatchEvent(new MessageEvent('supplier_roster.updated', { data: '{}' }))
  assert.equal(production, 1)
  assert.equal(contracts, 2)
  closeContracts()
  assert.equal(source.closed, true)
})
