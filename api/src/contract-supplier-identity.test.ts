import assert from 'node:assert/strict'
import test from 'node:test'
import { contractFieldSaveToken } from './contract-field-policy.js'
import { sameContractExportSnapshot } from './contract-export-commit.js'
import { mapContractList } from './labor-workspace-map.js'
import type { LaborQueryRow } from './labor-workspace-access.js'

const base = {
  id: 'contract', production_quote_id: 'production-quote', labor_id: 'labor', fields: { SKU: 'A1' },
  labor_status: '审核通过', contract_status: '已下发', final_price: 1, final_plate_fee: 0,
  supplier_code: 'SUP-00001',
} as LaborQueryRow

test('changing the actual supplier identity invalidates field-save and export snapshots even with an identical display name', () => {
  const other = { ...base, supplier_code: 'SUP-00002' }
  assert.notEqual(contractFieldSaveToken(base), contractFieldSaveToken(other))
  assert.equal(sameContractExportSnapshot([base], [other]), false)
  assert.equal(sameContractExportSnapshot([base], [{ ...base }]), true)
  assert.equal(mapContractList(base).supplierCode, 'SUP-00001')
  assert.equal(mapContractList({ ...base, supplier_code: null }).supplierCode, null)
})
