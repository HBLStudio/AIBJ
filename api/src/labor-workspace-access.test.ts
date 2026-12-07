import assert from 'node:assert/strict'
import test from 'node:test'
import { testRecordListSql } from './test-record-scope.js'
import {
  applyLaborVisibility,
  CONTRACT_WORKSPACE_VISIBLE_SQL,
  contractBusinessIdJoinSql,
  contractSelect,
  contractStatuses,
  effectiveContractStatusSql,
  effectiveLaborTypeSql,
  hasLaborWorkspaceAccess,
  laborCanReaderExport,
  laborCanWriteComments,
  laborBusinessIdJoinSql,
  laborSelect,
  relatedQuoteBusinessJoinSql,
  resolveLaborRowsByRequestIds,
  type LaborQueryRow,
  type WorkspaceRole,
} from './labor-workspace-access.js'

test('labor workspace access includes the read-only role', () => {
  assert.equal(hasLaborWorkspaceAccess(new Set(['labor_fee_reader'])), true)
  assert.equal(hasLaborWorkspaceAccess(new Set(['design_dev'])), true)
  assert.equal(hasLaborWorkspaceAccess(new Set(['sales'])), false)
  assert.equal(laborCanWriteComments(new Set(['labor_fee_reader'])), false)
  assert.equal(laborCanWriteComments(new Set(['quoter'])), true)
  assert.equal(laborCanWriteComments(new Set(['design_dev'])), true)
  assert.equal(laborCanWriteComments(new Set(['boss'])), true)
  assert.equal(laborCanWriteComments(new Set(['super_admin'])), true)
  assert.equal(laborCanReaderExport(new Set(['labor_fee_reader'])), true)
  assert.equal(laborCanReaderExport(new Set(['super_admin'])), false)
  assert.equal(laborCanReaderExport(new Set(['quoter'])), false)
  assert.equal(laborCanReaderExport(new Set(['boss'])), false)
})

test('reader export resolves selected labor ids in request order', () => {
  const rows = [
    { id: 'a', production_quote_id: 'pq-a', feishu_record_id: 'rec-a' },
    { id: 'b', production_quote_id: 'pq-b', feishu_record_id: 'rec-b' },
  ] as LaborQueryRow[]
  assert.equal(resolveLaborRowsByRequestIds(rows, ['a', 'missing']), null)
  assert.deepEqual(resolveLaborRowsByRequestIds(rows, ['rec-b', 'a'])?.map((item) => item.id), ['b', 'a'])
  assert.deepEqual(resolveLaborRowsByRequestIds(rows, ['a', 'a'])?.map((item) => item.id), ['a'])
})

test('visibility: reader and super_admin see all records', () => {
  const conditions: string[] = []
  const values: Array<string | number | string[]> = []
  applyLaborVisibility(conditions, values, new Set<WorkspaceRole>(['labor_fee_reader']), 'on-reader')
  assert.deepEqual(conditions, [testRecordListSql('pq')])
  applyLaborVisibility(conditions, values, new Set<WorkspaceRole>(['super_admin']), 'on-admin')
  assert.deepEqual(conditions, [testRecordListSql('pq'), testRecordListSql('pq')])
})

test('visibility: quoter-only is assigned records, boss-only hides 报价处理', () => {
  const quoterConditions: string[] = []
  const quoterValues: Array<string | number | string[]> = []
  applyLaborVisibility(quoterConditions, quoterValues, new Set<WorkspaceRole>(['quoter']), 'on-quoter')
  assert.deepEqual(quoterValues, ['on-quoter'])
  assert.equal(quoterConditions.some((item) => item.includes('effective_quoter_union_id')), true)

  const designDevConditions: string[] = []
  const designDevValues: Array<string | number | string[]> = []
  applyLaborVisibility(designDevConditions, designDevValues, new Set<WorkspaceRole>(['design_dev']), 'on-dev')
  assert.deepEqual(designDevValues, ['on-dev'])
  assert.equal(designDevConditions.some((item) => item.includes('effective_quoter_union_id')), true)

  const bossConditions: string[] = []
  applyLaborVisibility(bossConditions, [], new Set<WorkspaceRole>(['boss']), 'on-boss')
  assert.deepEqual(bossConditions, [testRecordListSql('pq'), `pq.labor_status <> '报价处理'`])

  const bothConditions: string[] = []
  applyLaborVisibility(bothConditions, [], new Set<WorkspaceRole>(['quoter', 'boss']), 'on-both')
  assert.deepEqual(bothConditions, [testRecordListSql('pq')])
})

test('contract select coalesces blank status to 未下发 and blank labor type to 原始工费', () => {
  assert.match(effectiveContractStatusSql, /未下发/)
  assert.match(effectiveLaborTypeSql, /原始工费/)
  assert.match(contractSelect, /AS labor_type/)
  assert.match(contractSelect, /AS contract_status/)
  assert.match(contractSelect, /AS production_source_origin/)
  assert.equal(contractSelect.includes(effectiveContractStatusSql), true)
  assert.equal(contractSelect.includes(effectiveLaborTypeSql), true)
  assert.match(laborSelect, /labor_business\.business_id AS business_id/)
  assert.doesNotMatch(laborSelect, /record_id = l\.id/)
  assert.match(contractSelect, /contract_business\.business_id AS business_id/)
  assert.doesNotMatch(contractSelect, /record_id = c\.id/)
  assert.match(laborBusinessIdJoinSql, /module = 'labor' AND labor_business\.record_id = l\.id/)
  assert.match(contractBusinessIdJoinSql, /module = 'contract' AND contract_business\.record_id = c\.id/)
  assert.match(laborSelect, /related_quote_business\.business_id AS related_quote_business_id/)
  assert.match(contractSelect, /related_quote_business\.business_id AS related_quote_business_id/)
  assert.doesNotMatch(laborSelect, /record_id = bq\.id/)
  assert.match(relatedQuoteBusinessJoinSql, /LIMIT 1/)
  assert.match(relatedQuoteBusinessJoinSql, /module = 'quotation'/)
  assert.equal(contractStatuses.has('已撤回'), true)
  assert.match(CONTRACT_WORKSPACE_VISIBLE_SQL, /审核通过/)
  assert.match(CONTRACT_WORKSPACE_VISIBLE_SQL, /已撤回/)
  assert.doesNotMatch(CONTRACT_WORKSPACE_VISIBLE_SQL, /老板审核/)
})
