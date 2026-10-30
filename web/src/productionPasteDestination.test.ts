import assert from 'node:assert/strict'
import test from 'node:test'
import { productionPasteDestination } from './productionPasteDestination'
import type { ProductionListRecord } from './productionWorkspaceTypes'

const rows = ['a', 'b', 'c'].map((id) => ({ id }) as ProductionListRecord)
const fields = ['remark', 'mabangOrder', 'productionRequirements']
const range = { anchor: { row: 'a', field: fields[0]! }, focus: { row: 'c', field: fields[2]! } }
test('mismatched matrices start at the active cell and require a preview', () => {
  const active = { row: 'b', field: fields[1]! }
  const result = productionPasteDestination(range, active, rows, fields, { cells: [['a', 'b'], ['c', 'd']] })
  assert.deepEqual(result.destination, { anchor: active, focus: active })
  assert.match(result.previewReason!, /从活动格/)
})
test('a scalar fills the selected range, matching rectangles cover it and one active cell expands normally', () => {
  assert.equal(productionPasteDestination(range, range.anchor, rows, fields, { cells: [['x']] }).destination, range)
  const matching = { cells: Array.from({ length: 3 }, () => ['a', 'b', 'c']) }
  assert.equal(productionPasteDestination(range, range.anchor, rows, fields, matching).previewReason, undefined)
  const one = { anchor: range.anchor, focus: range.anchor }
  assert.equal(productionPasteDestination(one, range.anchor, rows, fields, { cells: [['a', 'b']] }).previewReason, undefined)
})
