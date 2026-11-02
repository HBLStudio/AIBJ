import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveSupplierImportRows } from './supplier-roster-import.js'

const people = [{ name: '采购甲', unionId: 'on_a' }, { name: '采购乙', unionId: 'on_b' }]
const row = { rowNumber: 2, supplierName: '供应商甲', purchaser: '采购甲' }
test('supplier import resolves exact names or union_id and trims values', () => {
  assert.equal(resolveSupplierImportRows([{ ...row, supplierName: ' 供应商甲 ', purchaser: ' 采购甲 ' }], people)[0]?.purchaserUnionId, 'on_a')
  assert.equal(resolveSupplierImportRows([{ ...row, purchaser: 'on_b' }], people)[0]?.purchaserUnionId, 'on_b')
})
test('supplier import rejects blanks unknown inactive names open_id and duplicate names/rows', () => {
  for (const rows of [[], [{ ...row, supplierName: '' }], [{ ...row, purchaser: '' }], [{ ...row, purchaser: '未知' }], [{ ...row, purchaser: 'ou_bad' }], [row, { ...row, rowNumber: 3 }], [row, { ...row, supplierName: '乙' }], Array.from({ length: 201 }, (_, i) => ({ ...row, rowNumber: i + 2, supplierName: String(i) }))]) {
    assert.throws(() => resolveSupplierImportRows(rows, people))
  }
})
test('ambiguous names require union_id; 200 unique suppliers are allowed', () => {
  const ambiguous = [...people, { name: '采购甲', unionId: 'on_c' }]
  assert.throws(() => resolveSupplierImportRows([row], ambiguous), /重名/)
  assert.equal(resolveSupplierImportRows([{ ...row, purchaser: 'on_a' }], ambiguous).length, 1)
  assert.equal(resolveSupplierImportRows(Array.from({ length: 200 }, (_, i) => ({ ...row, rowNumber: i + 2, supplierName: String(i) })), people).length, 200)
})
