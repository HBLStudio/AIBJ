import assert from 'node:assert/strict'
import test from 'node:test'
import { productionFillDownSource } from './productionFillDown'
import type { ProductionListRecord } from './productionWorkspaceTypes'

const rows = ['a', 'b', 'c'].map((id) => ({ id, remark: id, mabangOrder: id + '-order' }) as ProductionListRecord)
const fields = ['remark', 'mabangOrder']

test('fill down copies the top row across every selected column and leaves the top row unchanged', () => {
  const result = productionFillDownSource({ anchor: { row: 'c', field: 'mabangOrder' }, focus: { row: 'a', field: 'remark' } }, rows, fields)
  assert.equal(result.sourceRow, 'a')
  assert.deepEqual(result.cells, [['a', 'a-order'], ['a', 'a-order']])
  assert.deepEqual(result.destination.anchor, { row: 'b', field: 'remark' })
  assert.deepEqual(result.destination.focus, { row: 'c', field: 'mabangOrder' })
})

test('one selected row copies from the row immediately above and reads pending drafts', () => {
  const result = productionFillDownSource({ anchor: { row: 'b', field: 'remark' }, focus: { row: 'b', field: 'mabangOrder' } }, rows, fields, (field) => field === 'remark' ? 'draft' : '0')
  assert.deepEqual(result.cells, [['draft', '0']])
  assert.equal(result.sourceRow, 'a')
  assert.equal(result.destination.anchor.row, 'b')
})

test('fill down never reads outside the current page or accepts stale selections', () => {
  assert.throws(() => productionFillDownSource({ anchor: { row: 'a', field: 'remark' }, focus: { row: 'a', field: 'remark' } }, rows, fields), /首行上方没有数据/)
  assert.throws(() => productionFillDownSource({ anchor: { row: 'gone', field: 'remark' }, focus: { row: 'b', field: 'remark' } }, rows, fields), /选区已变化/)
})
