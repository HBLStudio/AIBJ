import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyContractVisibility,
  CONTRACT_EXPORTABLE_STATUSES,
  CONTRACT_ISSUE_STATUSES,
  contractCanExport,
  effectiveContractStatus,
  resolveContractRowsByRequestIds,
} from './contract-access.js'
import type { LaborQueryRow } from './labor-workspace-access.js'

function row(id: string, extras?: Partial<LaborQueryRow>): LaborQueryRow {
  return {
    id,
    production_quote_id: `pq-${id}`,
    feishu_record_id: `rec-${id}`,
    ...extras,
  } as LaborQueryRow
}

test('purchaser visibility is scoped to purchaser_union_id; super admin is not', () => {
  const purchaser: Array<string | number | string[]> = []
  const purchaserConditions: string[] = []
  applyContractVisibility(purchaserConditions, purchaser, new Set(['purchaser']), 'on-buy')
  assert.deepEqual(purchaser, ['on-buy', ['广州番禺玉锦福', '向先生'], '黄亚晓'])
  assert.match(purchaserConditions.join(' '), /purchaser_union_id/)
  assert.match(purchaserConditions.join(' '), /supplier_name/)

  const adminConditions: string[] = []
  const adminValues: Array<string | number | string[]> = []
  applyContractVisibility(adminConditions, adminValues, new Set(['super_admin']), 'on-admin')
  assert.deepEqual(adminConditions, [])
  assert.deepEqual(adminValues, [])
})

test('unresolved selected ids fail closed without leaking existence', () => {
  const rows = [row('a'), row('b')]
  assert.equal(resolveContractRowsByRequestIds(rows, ['a', 'missing']), null)
  assert.deepEqual(resolveContractRowsByRequestIds(rows, ['rec-b', 'a'])?.map((item) => item.id), ['b', 'a'])
  assert.deepEqual(resolveContractRowsByRequestIds(rows, ['a', 'a'])?.map((item) => item.id), ['a'])
})

test('exportable statuses include already issued contracts; issue statuses do not', () => {
  assert.equal(CONTRACT_EXPORTABLE_STATUSES.has('未下发'), true)
  assert.equal(CONTRACT_EXPORTABLE_STATUSES.has('已下发'), true)
  assert.equal(CONTRACT_EXPORTABLE_STATUSES.has('已变更'), true)
  assert.equal(CONTRACT_EXPORTABLE_STATUSES.has('已撤回'), false)
  assert.equal(CONTRACT_ISSUE_STATUSES.has('已下发'), false)
  assert.equal(CONTRACT_ISSUE_STATUSES.has('已撤回'), false)
  assert.equal(contractCanExport(new Set(['purchaser'])), true)
  assert.equal(contractCanExport(new Set(['quoter'])), false)
  assert.equal(effectiveContractStatus(null), '未下发')
  assert.equal(effectiveContractStatus(''), '未下发')
  assert.equal(effectiveContractStatus(' 已下发 '), '已下发')
})
