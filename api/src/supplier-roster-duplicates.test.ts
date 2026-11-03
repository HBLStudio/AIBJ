import assert from 'node:assert/strict'
import test from 'node:test'
import { ensureSupplierDuplicateSchedule, nextSupplierSummary, supplierSummaryDate } from './supplier-roster-duplicates.js'
import { resolveSupplierOverwrite } from './supplier-roster-overwrite.js'

test('supplier daily summary follows Beijing 10:00 across server timezones and date changes', () => {
  assert.equal(supplierSummaryDate(new Date('2026-11-03T17:00:00Z')), '2026-11-04')
  assert.equal(nextSupplierSummary(new Date('2026-11-03T01:59:59Z')).toISOString(), '2026-11-03T02:00:00.000Z')
  assert.equal(nextSupplierSummary(new Date('2026-11-03T02:00:00Z')).toISOString(), '2026-11-04T02:00:00.000Z')
  assert.equal(nextSupplierSummary(new Date('2026-12-31T22:00:00Z')).toISOString(), '2027-01-01T02:00:00.000Z')
})

test('summary queues the next slot and catches up today once using persistent date keys', async () => {
  const keys = new Set<string>()
  const db = { query: async (_sql: string, params: unknown[]) => { keys.add(String(params[2])); return { rows: [] } } }
  await ensureSupplierDuplicateSchedule(db as never, new Date('2026-11-03T01:00:00Z'))
  assert.deepEqual([...keys], ['supplier.roster.duplicates.check:2026-11-03'])
  await ensureSupplierDuplicateSchedule(db as never, new Date('2026-11-03T04:00:00Z'))
  await ensureSupplierDuplicateSchedule(db as never, new Date('2026-11-03T05:00:00Z'))
  assert.deepEqual([...keys], ['supplier.roster.duplicates.check:2026-11-03', 'supplier.roster.duplicates.check:2026-11-04'])
})

test('overwrite preserves Excel duplicates and matches active union identities without granting roles', () => {
  const rows = [{ rowNumber: 2, supplierName: ' 公司 ', purchaser: '甲' }, { rowNumber: 3, supplierName: '公司', purchaser: '乙' }, { rowNumber: 4, supplierName: '公司', purchaser: '甲' }]
  const users = [{ name: '甲', union_id: 'on_a', is_active: true }, { name: '乙', union_id: 'on_b', is_active: true }]
  assert.deepEqual(resolveSupplierOverwrite(rows, users).map((row) => [row.supplierName, row.unionId]), [['公司', 'on_a'], ['公司', 'on_b'], ['公司', 'on_a']])
  assert.throws(() => resolveSupplierOverwrite([], users), /empty_refused/)
  assert.throws(() => resolveSupplierOverwrite(rows, [{ ...users[0]!, is_active: false }, users[1]!]), /person_not_unique/)
  assert.throws(() => resolveSupplierOverwrite(rows, [...users, { name: '甲', union_id: 'on_other', is_active: true }]), /person_not_unique/)
})
