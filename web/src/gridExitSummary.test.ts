import assert from 'node:assert/strict'
import test from 'node:test'
import { newGridRow } from './productionOrderGridModel'
import type { QuoteGridRow } from './quoteGridModel'
import { productionGridExitSummary, quoteGridExitSummary } from './gridExitSummary'

const image = new File(['image'], 'product.png', { type: 'image/png' })
const quoteRow = (): QuoteGridRow => ({ id: 'blank', sku: '', material: '', style: '', customer: '', productionRequirement: '', source: 'image', images: [], files: [] })

test('quote exit excludes blank rows and counts both product and CAD images once', () => {
  const row = { ...quoteRow(), sku: 'SKU', images: [{ id: 'image', url: 'blob:image', name: image.name, file: image }], cadImages: [{ id: 'cad', url: 'blob:cad', name: image.name, file: image }], files: [image] }
  assert.deepEqual(quoteGridExitSummary([quoteRow(), row]), { rowCount: 1, attachmentCount: 2 })
  assert.deepEqual(quoteGridExitSummary([{ ...quoteRow(), sku: '  ' }]), { rowCount: 0, attachmentCount: 0 })
})

test('production exit excludes saved and default-only rows, but keeps false choices and zero values', () => {
  const saved = { ...newGridRow(), sku: 'SAVED', ok: true, attachments: [{ slot: 'productImages' as const, file: image }] }
  const files = { ...newGridRow(), attachments: [{ slot: 'dxfFiles' as const, file: image }] }
  assert.deepEqual(productionGridExitSummary([newGridRow(), saved, files, { ...newGridRow(), needsCadConfirmation: false }, { ...newGridRow(), customerVersionFee: '0' }]), { rowCount: 3, attachmentCount: 1 })
  assert.deepEqual(productionGridExitSummary([saved]), { rowCount: 0, attachmentCount: 0 })
})
