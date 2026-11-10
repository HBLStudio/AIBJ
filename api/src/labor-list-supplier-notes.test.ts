import assert from 'node:assert/strict'
import test from 'node:test'
import { mapLaborList } from './labor-workspace-map.js'
import type { LaborQueryRow } from './labor-workspace-access.js'
import { laborColumnFilterExpressions } from './labor-list-query.js'

test('supplier note list can follow the persisted local labor quote association', () => {
  assert.match(laborColumnFilterExpressions.supplierNotes.expression, /q\.id = l\.quote_id/)
})

test('labor list reads the current supplier note aggregate without restoring retired fields', () => {
  const row = {
    id: 'labor-notes',
    fields: { 供应商备注: '旧资料不能恢复', supplierNote: '旧资料不能恢复' },
    list_supplier_notes: '先写的报价备注\n后写的工费备注',
  } as unknown as LaborQueryRow
  const notes = (source: LaborQueryRow) => (mapLaborList(source) as unknown as { supplierNotes?: string | null }).supplierNotes
  assert.equal(notes(row), '先写的报价备注\n后写的工费备注')
  assert.equal(notes({ ...row, list_supplier_notes: '' } as LaborQueryRow), null)
  assert.equal(notes({ ...row, list_supplier_notes: null } as LaborQueryRow), null)
  assert.equal(notes({ ...row, list_supplier_notes: undefined } as LaborQueryRow), null)
})
