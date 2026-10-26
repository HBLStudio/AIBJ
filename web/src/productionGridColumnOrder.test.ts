import assert from 'node:assert/strict'
import test from 'node:test'
import { readProductionGridColumnOrder, saveProductionGridColumnOrder } from './productionGridColumnOrder'

test('saves normalized browser preferences separately for each creation role', () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const data = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value) } })
  try {
    assert.equal(saveProductionGridColumnOrder('design_dev', ['productImages', 'supplierUnitPrice', 'productImages', 'salePrice']), true)
    assert.deepEqual(readProductionGridColumnOrder('design_dev').slice(0, 2), ['productImages', 'supplierUnitPrice'])
    assert.equal(readProductionGridColumnOrder('sales')[0], 'sku')
    assert.equal(readProductionGridColumnOrder('quoter')[0], 'sku')
    for (const key of data.keys()) data.set(key, '{corrupt')
    assert.equal(readProductionGridColumnOrder('design_dev')[0], 'sku')
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
})

test('blocked browser storage falls back to the default order without throwing', () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('blocked') } })
  try {
    assert.equal(readProductionGridColumnOrder('sales')[0], 'sku')
    assert.equal(saveProductionGridColumnOrder('sales', ['productImages']), false)
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
})
