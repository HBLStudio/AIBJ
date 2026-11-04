import assert from 'node:assert/strict'
import test from 'node:test'
import { productionAttachmentLayout } from './productionAttachmentLayout'

test('a single attachment uses all available space', () => {
  assert.deepEqual(productionAttachmentLayout(1, 180, 224), { columns: 1, rows: 1, rowHeight: 224 })
})

test('tiling responds to both width and height without fixed thumbnail caps', () => {
  assert.equal(productionAttachmentLayout(3, 180, 180).columns, 2)
  assert.equal(productionAttachmentLayout(3, 180, 68).columns, 3)
  assert.equal(productionAttachmentLayout(3, 100, 220).columns, 1)
  assert.equal(productionAttachmentLayout(4, 220, 220).rowHeight, 107)
})

test('dense short cells retain readable tile height and scroll', () => {
  const layout = productionAttachmentLayout(18, 140, 44)
  assert.ok(layout.columns <= 2)
  assert.equal(layout.rowHeight, 44)
  assert.ok(layout.rows * layout.rowHeight > 44)
  assert.equal(productionAttachmentLayout(1, 0, 0).rowHeight, 44)
  assert.equal(productionAttachmentLayout(0, 0, 0).columns, 1)
  assert.equal(productionAttachmentLayout(100, 140, 44).columns, 2)
})
