import assert from 'node:assert/strict'
import test from 'node:test'
import { defaultLaborVisibleFields } from './laborTypes'
import { loadLaborColumns } from './useLaborColumns'

test('old saved labor layouts gain the new salesperson column without losing existing order or hidden columns', () => {
  const saved = JSON.stringify({ order: ['sku', 'quoter'], hidden: ['quoter'] })
  const loaded = loadLaborColumns(() => saved)
  assert.deepEqual(loaded.order.slice(0, 2), ['sku', 'quoter'])
  assert.ok(loaded.visible.includes('salesperson'))
  assert.ok(!loaded.visible.includes('quoter'))
})

test('labor column loading preserves an explicitly hidden salesperson and tolerates unavailable storage', () => {
  assert.ok(!loadLaborColumns(() => JSON.stringify({ hidden: ['salesperson'] })).visible.includes('salesperson'))
  assert.deepEqual(loadLaborColumns(() => { throw new Error('storage unavailable') }).visible, defaultLaborVisibleFields)
})

test('old labor layouts gain supplier notes while explicit hiding survives reload', () => {
  const saved = JSON.stringify({ order: ['sku', 'supplier'], hidden: ['sku'] })
  const loaded = loadLaborColumns(() => saved)
  assert.ok(loaded.visible.includes('supplierNotes'))
  assert.deepEqual(loaded.order.slice(0, 2), ['sku', 'supplier'])
  assert.ok(!loaded.visible.includes('sku'))
  assert.ok(!loadLaborColumns(() => JSON.stringify({
    order: loaded.order, hidden: ['supplierNotes'],
  })).visible.includes('supplierNotes'))
})
