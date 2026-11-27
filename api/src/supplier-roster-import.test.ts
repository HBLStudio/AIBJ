import assert from 'node:assert/strict'
import test from 'node:test'
import { applySupplierImport } from './supplier-roster-import.js'

const rows = ['新增', '已存在', '冲突', '故障', '后续'].map((supplierName, i) => ({ rowNumber: i + 2, supplierName, purchaser: '采购甲', purchaserUnionId: 'on_a' }))
test('supplier import preserves partial success reports conflicts and continues after row failure', async () => {
  const created: string[] = [], errors: number[] = []
  const results = await applySupplierImport(rows, {
    findExisting: async (name) => name === '已存在' ? [{ purchaser: 'on_a', supplierCode: 'SUP-00001', nameMatches: true }] : name === '冲突' ? [{ purchaser: 'on_b', supplierCode: 'SUP-00002', nameMatches: true }] : [],
    create: async (row) => { if (row.supplierName === '故障') throw new Error('unavailable'); created.push(row.supplierName) },
    reportError: (_, row) => { errors.push(row) },
  })
  assert.deepEqual(results.map((row) => row.status), ['created', 'existing', 'failed', 'failed', 'created'])
  assert.deepEqual(created, ['新增', '后续'])
  assert.deepEqual(errors, [5])
})
test('replaying a successful import or an ambiguous response skips the same supplier without overwriting', async () => {
  const records = new Map<string, string>()
  const effects = {
    findExisting: async (name: string) => records.has(name) ? [{ purchaser: records.get(name)!, supplierCode: 'SUP-00001', nameMatches: true }] : [],
    create: async (row: typeof rows[number]) => { records.set(row.supplierName, row.purchaserUnionId) },
    reportError: () => undefined,
  }
  assert.equal((await applySupplierImport([rows[0]!], effects))[0]?.status, 'created')
  assert.equal((await applySupplierImport([rows[0]!], effects))[0]?.status, 'existing')
  assert.equal(records.size, 1)
  assert.equal((await applySupplierImport([{ ...rows[0]!, purchaserUnionId: 'on_b' }], effects))[0]?.status, 'failed')
  assert.equal(records.get('新增'), 'on_a')
})
