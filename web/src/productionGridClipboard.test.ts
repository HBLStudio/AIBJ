import assert from 'node:assert/strict'
import test from 'node:test'
import { newGridRow } from './productionOrderGridModel'
import { pasteProductionGridClipboard } from './productionGridClipboard'

const image = (name = 'image.png') => new File(['image'], name, { type: 'image/png' })

test('large product paste is allowed for sales production and rejected for labor entry', () => {
  const file = new File([new Uint8Array(17 * 1024 * 1024)], 'large.png', { type: 'image/png' })
  const source = [newGridRow()]
  const rows = pasteProductionGridClipboard(source, 0, 0, null, [[[file]]], [], 'sales', ['productImages'])
  assert.equal(rows[0].attachments![0].file, file)
  assert.deepEqual(source[0].attachments, [])
  assert.throws(() => pasteProductionGridClipboard(source, 0, 0, null, [[[file]]], [], 'design_dev', ['productImages']), /16MB/)
})

test('mixed image and text paste follows interleaved user columns', () => {
  const product = image(), packaging = image('pack.png')
  const rows = pasteProductionGridClipboard([newGridRow()], 0, 0, [['product.png', '3.5', 'pack.png', 'SKU-1']], [[[product], [], [packaging], []]], [], 'design_dev', ['productImages', 'supplierUnitPrice', 'packagingImages', 'sku'])
  assert.equal(rows[0]!.supplierUnitPrice, '3.5')
  assert.equal(rows[0]!.sku, 'SKU-1')
  assert.deepEqual(rows[0]!.attachments, [{ slot: 'productImages', file: product }, { slot: 'packagingImages', file: packaging }])
})

test('headers map image and text destinations independently of current order', () => {
  const product = image()
  const rows = pasteProductionGridClipboard([newGridRow()], 0, 2, [['SKU', '产品图', '单价'], ['HEAD-1', '', '0']], [[[], [], []], [[], [product], []]], [], 'design_dev', ['supplierUnitPrice', 'sku', 'packagingImages', 'productImages'])
  assert.equal(rows.length, 1)
  assert.equal(rows[0]!.sku, 'HEAD-1')
  assert.equal(rows[0]!.supplierUnitPrice, '0')
  assert.deepEqual(rows[0]!.attachments, [{ slot: 'productImages', file: product }])
})

test('text range ignores rendered preview images that are not in attachment columns', () => {
  const rows = pasteProductionGridClipboard([newGridRow()], 0, 0, [['2'], ['3']], [[[image()]], [[]]], [], 'sales', ['orderQuantity'])
  assert.deepEqual(rows.map((row) => row.orderQuantity), ['2', '3'])
  assert.deepEqual(rows.map((row) => row.attachments), [[], []])
})

test('image-only paste and DXF files use their reordered attachment slots', () => {
  const product = image()
  const rows = pasteProductionGridClipboard([newGridRow()], 0, 0, null, [[[product]]], [product], 'sales', ['productImages', 'dxfFiles'])
  const dxf = new File(['drawing'], 'drawing.dxf')
  const updated = pasteProductionGridClipboard(rows, 0, 1, null, [[[]]], [dxf], 'sales', ['productImages', 'dxfFiles'])
  assert.deepEqual(updated[0]!.attachments, [{ slot: 'productImages', file: product }, { slot: 'dxfFiles', file: dxf }])
})

test('invalid attachments, protected rows and oversized ranges never mutate source drafts', () => {
  const rows = [{ ...newGridRow(), sku: 'KEEP' }]
  const file = new File(['pdf'], 'not-image.pdf', { type: 'application/pdf' })
  assert.throws(() => pasteProductionGridClipboard(rows, 0, 0, [['NEW', '']], [[[], [file]]], [], 'sales', ['sku', 'productImages']), /仅支持图片/)
  assert.equal(rows[0]!.sku, 'KEEP')
  assert.deepEqual(rows[0]!.attachments, [])
  assert.throws(() => pasteProductionGridClipboard([{ ...rows[0]!, ok: true }], 0, 0, null, [[[image()]]], [], 'sales', ['productImages']), /已创建/)
  assert.throws(() => pasteProductionGridClipboard(rows, 99, 0, null, [[[image()]], [[image()]]], [], 'sales', ['productImages']), /超过 100 行/)
  assert.throws(() => pasteProductionGridClipboard(rows, 0, 0, [['filename.png']], [[[]]], [], 'sales', ['productImages']), /附件名称不能代替文件/)
})
