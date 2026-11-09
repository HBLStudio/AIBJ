import assert from 'node:assert/strict'
import test from 'node:test'
import { fillQuoteGridDown, parseQuoteGridClipboard, pasteQuoteGridCells, quoteGridColumns, type QuoteGridRow } from './quoteGridModel'

function row(): QuoteGridRow {
  return { id: 'row', images: [], productionRequirement: '', material: '', style: '', customer: '', sku: '', source: 'image', files: [] }
}

test('supplier note supports multiline paste and fill down', () => {
  const pasted = pasteQuoteGridCells([row(), row()], 0, 0, [['供应商备注', 'SKU'], ['第一行\n第二行', 'A']], row)
  assert.equal(pasted[0].supplierNote, '第一行\n第二行')
  const column = quoteGridColumns.findIndex(({ key }) => key === 'supplierNote')
  assert.equal(fillQuoteGridDown(pasted, 0, 1, column)[1].supplierNote, '第一行\n第二行')
})

test('parses quoted Excel cells containing tabs and newlines', () => {
  assert.deepEqual(parseQuoteGridClipboard('SKU\t补充描述\nA-1\t"第一行\n第二行"'), [
    ['SKU', '补充描述'], ['A-1', '第一行\n第二行'],
  ])
})

test('pastes a header-mapped quote range into editable rows', () => {
  const result = pasteQuoteGridCells([row()], 0, 0, [
    ['客户名称', '材质', 'SKU'], ['客户甲', 'S925', 'SKU-1'], ['客户乙', '14K', 'SKU-2'],
  ], row)
  assert.equal(result.length, 2)
  assert.deepEqual(result.map(({ sku, material, customer }) => ({ sku, material, customer })), [
    { sku: 'SKU-1', material: 'S925', customer: '客户甲' }, { sku: 'SKU-2', material: '14K', customer: '客户乙' },
  ])
})

test('rejects quote pastes that exceed the 100 row limit', () => {
  assert.throws(() => pasteQuoteGridCells(Array.from({ length: 100 }, row), 99, 0, [['SKU-1'], ['SKU-2']], row), /100 行/)
})

test('normalizes pasted dropdown values and rejects invalid values without partially applying the paste', () => {
  const rows = [row()]
  const normalized = pasteQuoteGridCells(rows, 0, 2, [['18K金', '耳钉']], row)
  assert.equal(normalized[0].material, '18K')
  assert.equal(normalized[0].style, '耳钉')

  assert.throws(
    () => pasteQuoteGridCells(rows, 0, 2, [['S925', '未知款式']], row),
    /第 1 行款式“未知款式”不在下拉选项中，粘贴已取消/,
  )
  assert.equal(rows[0].material, '')
  assert.equal(rows[0].style, '')
})

test('validates header-mapped dropdown cells and reports destination row numbers', () => {
  assert.throws(
    () => pasteQuoteGridCells([row(), row()], 1, 0, [['款式', '材质'], ['陌生款式', 'S925']], row),
    /第 2 行款式“陌生款式”不在下拉选项中，粘贴已取消/,
  )
})

test('allows a pasted product-image column after the regular quote fields', () => {
  const result = pasteQuoteGridCells([row()], 0, 2, [['S925', '戒指', '111', '']], row)
  assert.deepEqual(result[0] && {
    material: result[0].material,
    style: result[0].style,
    customer: result[0].customer,
  }, { material: 'S925', style: '戒指', customer: '111' })
})

test('recognizes 产品图片 in a header-mapped paste without validating its placeholder text', () => {
  const result = pasteQuoteGridCells([row()], 0, 0, [
    ['材质', '款式', '客户名称', '产品图片'], ['S925', '戒指', '111', '图片1 图片2'],
  ], row)
  assert.deepEqual(result[0] && {
    material: result[0].material,
    style: result[0].style,
    customer: result[0].customer,
  }, { material: 'S925', style: '戒指', customer: '111' })
})

test('fills a selected quote column down without changing other fields', () => {
  const rows = pasteQuoteGridCells([row(), row(), row()], 0, 0, [['SKU-1']], row)
  rows[0].customer = '客户一'
  const filled = fillQuoteGridDown(rows, 0, 2, 0)
  assert.deepEqual(filled.map((item) => item.sku), ['SKU-1', 'SKU-1', 'SKU-1'])
  assert.deepEqual(filled.map((item) => item.customer), ['客户一', '', ''])
})

test('CAD headers and fill-down keep CAD separate from required product images', () => {
  const source = { ...row(), images: [{ id: 'product', name: 'p.png', url: 'p.png' }], cadImages: [{ id: 'cad', name: 'c.png', url: 'c.png' }] }
  const result = pasteQuoteGridCells([source, row()], 0, 0, [['CAD图', '产品图片', '客户名称'], ['cad.png', 'product.png', '客户']], row)
  assert.deepEqual(result[0].images, source.images)
  assert.deepEqual(result[0].cadImages, source.cadImages)
  const filled = fillQuoteGridDown(result, 0, 1, quoteGridColumns.length + 1)
  assert.deepEqual(filled[1].cadImages, source.cadImages)
  assert.deepEqual(filled[1].images, [])
})
