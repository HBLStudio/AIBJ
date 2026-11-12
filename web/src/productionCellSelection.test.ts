import assert from 'node:assert/strict'
import test from 'node:test'
import { cellInProductionRange, productionRangeHtml, productionRangeText, type ProductionCellRange } from './productionCellSelection'
import type { ProductionListRecord } from './productionWorkspaceTypes'

const row = (id: string, sku: string, note: string) => ({ id, sku, businessSku: sku, productionRequirements: note } as ProductionListRecord)

test('production cell ranges serialize as rectangular TSV', () => {
  const rows = [row('one', 'SKU-1', 'first'), row('two', 'SKU-2', 'second')]
  const range: ProductionCellRange = { anchor: { row: 'two', field: 'sku' }, focus: { row: 'one', field: 'productionRequirements' } }
  assert.equal(productionRangeText(range, rows, ['sku', 'productionRequirements']), '"SKU-1\n—"\tfirst\n"SKU-2\n—"\tsecond')
})

test('production cell ranges quote values containing tabs or newlines', () => {
  const rows = [row('one', 'SKU-1', 'line 1\nline 2')]
  const range: ProductionCellRange = { anchor: { row: 'one', field: 'productionRequirements' }, focus: { row: 'one', field: 'productionRequirements' } }
  assert.equal(productionRangeText(range, rows, ['productionRequirements']), '"line 1\nline 2"')
})

test('a column range covers every row on the current page and no other column', () => {
  const rows = [row('one', 'SKU-1', 'first'), row('two', 'SKU-2', 'second')]
  const range: ProductionCellRange = { anchor: { row: 'one', field: 'sku' }, focus: { row: 'two', field: 'sku' } }
  assert.equal(cellInProductionRange(range, 'one', 'sku', rows, ['sku', 'productionRequirements']), true)
  assert.equal(cellInProductionRange(range, 'two', 'sku', rows, ['sku', 'productionRequirements']), true)
  assert.equal(cellInProductionRange(range, 'one', 'productionRequirements', rows, ['sku', 'productionRequirements']), false)
})

test('production HTML clipboard uses image cells for Excel', () => {
  const rows = [{ ...row('one', 'SKU-1', 'first'), image: '/api/production-workspace/one/images/photo-1', productImages: [{ url: '/api/production-workspace/one/images/photo-1', name: '产品图', fileToken: 'photo-1' }] }]
  const range: ProductionCellRange = { anchor: { row: 'one', field: 'sku' }, focus: { row: 'one', field: 'image' } }
  const html = productionRangeHtml(range, rows, ['sku', 'image'], 'https://aibj.example')
  assert.match(html, /<table>/)
  assert.match(html, /<td x:str data-aibj-type="text" style="white-space:pre-wrap;mso-number-format:[^"]+">SKU-1<br style="mso-data-placement:same-cell">—<\/td>/)
  assert.match(html, /<img src="https:\/\/aibj\.example\/api\/production-workspace\/one\/images\/photo-1"/)
  assert.doesNotMatch(html, /<td>\/api\/production-workspace\/one\/images\/photo-1<\/td>/)
})
