import assert from 'node:assert/strict'
import test from 'node:test'
import { clearProductionGridDraft, loadProductionGridDraft, saveProductionGridDraft } from './productionDraftStorage'
import { newGridRow } from './productionOrderGridModel'

function withSessionStorage(run: () => void) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  const data = new Map<string, string>()
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value) } })
  try { run() } finally {
    if (previous) Object.defineProperty(globalThis, 'sessionStorage', previous)
    else Reflect.deleteProperty(globalThis, 'sessionStorage')
  }
}

test('production drafts are isolated by owner and role and omit attachments', () => {
  withSessionStorage(() => {
    const row = newGridRow()
    row.sku = 'SKU-1'
    row.attachments = [{ slot: 'productImages', file: new File(['x'], 'product.png', { type: 'image/png' }) }]
    saveProductionGridDraft('union-a', 'sales', [row])
    assert.equal(loadProductionGridDraft('union-b', 'sales'), null)
    assert.equal(loadProductionGridDraft('union-a', 'design_dev'), null)
    const restored = loadProductionGridDraft('union-a', 'sales')
    assert.equal(restored?.rows[0]?.sku, 'SKU-1')
    assert.deepEqual(restored?.rows[0]?.attachments, [])
    assert.equal(restored?.hadAttachments, true)
    clearProductionGridDraft('union-a', 'sales')
    assert.equal(loadProductionGridDraft('union-a', 'sales'), null)
  })
})
