import assert from 'node:assert/strict'
import test from 'node:test'
import {
  canBatchUpdateLaborFinalResults,
  canCreateExcelProductionOrders,
  excelProductionOrderOriginsForRoles,
  hasLaborQuoterPowers,
  laborActionAllowed,
  laborActionDenial,
  laborActionExpectedStatuses,
  laborCanLinkRelatedQuote,
  laborCanMarkQuoterNotes,
  laborIsUrgent,
  laborUrgentTooSoon,
} from './labor-actions.js'

test('batch final results follow role-specific labor statuses', () => {
  assert.equal(canBatchUpdateLaborFinalResults(['boss'], '老板审核'), true)
  assert.equal(canBatchUpdateLaborFinalResults(['boss'], '报价处理'), false)
  assert.equal(canBatchUpdateLaborFinalResults(['quoter'], '报价处理'), true)
  assert.equal(canBatchUpdateLaborFinalResults(['quoter'], '老板审核'), false)
  assert.equal(canBatchUpdateLaborFinalResults(['design_dev'], '报价处理'), false)
  assert.equal(canBatchUpdateLaborFinalResults(['labor_fee_reader'], '老板审核'), false)
  assert.equal(canBatchUpdateLaborFinalResults(['super_admin'], '报价处理'), true)
  assert.equal(canBatchUpdateLaborFinalResults(['quoter']), true)
})

test('labor action expected statuses cover batch and increase actions', () => {
  assert.deepEqual(laborActionExpectedStatuses('submit_review'), ['报价处理', '退回报价'])
  assert.deepEqual(laborActionExpectedStatuses('return_to_follower'), ['报价处理', '退回报价'])
  assert.deepEqual(laborActionExpectedStatuses('withdraw_review'), ['老板审核'])
  assert.deepEqual(laborActionExpectedStatuses('urgent'), ['老板审核'])
  assert.deepEqual(laborActionExpectedStatuses('approve'), ['老板审核'])
  assert.deepEqual(laborActionExpectedStatuses('return'), ['老板审核'])
  assert.deepEqual(laborActionExpectedStatuses('withdraw_approval'), ['审核通过'])
  assert.deepEqual(laborActionExpectedStatuses('update_labor'), [])
  assert.deepEqual(laborActionExpectedStatuses('increase_labor'), ['审核通过'])
  assert.deepEqual(laborActionExpectedStatuses('save'), [])
})

test('wrong labor status is mismatch, not a permission error', () => {
  assert.equal(laborActionDenial(['boss'], 'approve', '审核通过'), 'labor_status_mismatch')
  assert.equal(laborActionDenial(['quoter'], 'submit_review', '老板审核'), 'labor_status_mismatch')
  assert.equal(laborActionDenial(['quoter'], 'withdraw_review', '报价处理'), 'labor_status_mismatch')
  assert.equal(laborActionDenial(['quoter'], 'withdraw_review', '审核通过'), 'labor_status_mismatch')
  assert.equal(laborActionDenial(['quoter'], 'return_to_follower', '审核通过'), 'labor_status_mismatch')
  assert.equal(laborActionDenial(['boss'], 'return', '报价处理'), 'labor_status_mismatch')
  assert.equal(laborActionDenial(['boss'], 'withdraw_approval', '老板审核'), 'labor_status_mismatch')
  assert.equal(laborActionAllowed(['boss'], 'approve', '审核通过'), false)
})

test('matching status with the wrong role stays forbidden', () => {
  assert.equal(laborActionDenial(['quoter'], 'approve', '老板审核'), 'labor_action_forbidden')
  assert.equal(laborActionDenial(['boss'], 'submit_review', '报价处理'), 'labor_action_forbidden')
  assert.equal(laborActionDenial(['boss'], 'withdraw_review', '老板审核'), 'labor_action_forbidden')
  assert.equal(laborActionDenial(['labor_fee_reader'], 'submit_review', '报价处理'), 'labor_action_forbidden')
  assert.equal(laborActionDenial(['quoter'], 'approve', '审核通过'), 'labor_status_mismatch')
  assert.equal(laborActionDenial(['quoter'], 'withdraw_approval', '审核通过'), 'labor_action_forbidden')
})

test('allowed labor actions have no denial', () => {
  assert.equal(laborActionDenial(['boss'], 'approve', '老板审核'), null)
  assert.equal(laborActionDenial(['quoter'], 'submit_review', '报价处理'), null)
  assert.equal(laborActionDenial(['quoter'], 'withdraw_review', '老板审核'), null)
  assert.equal(laborActionDenial(['quoter'], 'urgent', '老板审核'), null)
  assert.equal(laborActionDenial(['boss'], 'urgent', '老板审核'), 'labor_action_forbidden')
  assert.equal(laborActionDenial(['super_admin'], 'withdraw_review', '老板审核'), null)
  assert.equal(laborActionDenial(['super_admin'], 'return_to_follower', '退回报价'), null)
  assert.equal(laborActionDenial(['boss'], 'withdraw_approval', '审核通过'), null)
  assert.equal(laborActionDenial(['super_admin'], 'withdraw_approval', '审核通过'), null)
})

test('new labor entry is limited to design development, including for super admins', () => {
  assert.deepEqual(excelProductionOrderOriginsForRoles(['design_dev']), ['design_dev'])
  assert.deepEqual(excelProductionOrderOriginsForRoles(['quoter']), [])
  assert.deepEqual(excelProductionOrderOriginsForRoles(['quoter', 'sales']), [])
  assert.deepEqual(excelProductionOrderOriginsForRoles(['super_admin']), ['design_dev'])
  assert.deepEqual(excelProductionOrderOriginsForRoles(['super_admin', 'quoter']), ['design_dev'])
  assert.deepEqual(excelProductionOrderOriginsForRoles(['design_dev', 'quoter']), ['design_dev'])
  assert.deepEqual(excelProductionOrderOriginsForRoles(['boss']), [])
  assert.equal(canCreateExcelProductionOrders(['quoter']), false)
  assert.equal(canCreateExcelProductionOrders(['design_dev']), true)
  assert.equal(canCreateExcelProductionOrders(['sales']), false)
})

test('quoters can link or replace a related quote while editable', () => {
  assert.equal(laborCanLinkRelatedQuote(['quoter'], '报价处理'), true)
  assert.equal(laborCanLinkRelatedQuote(['quoter'], '退回报价'), true)
  assert.equal(laborCanLinkRelatedQuote(['design_dev'], '报价处理'), true)
  assert.equal(laborCanLinkRelatedQuote(['super_admin'], '报价处理'), true)
  assert.equal(laborCanLinkRelatedQuote(['quoter'], '老板审核'), false)
  assert.equal(laborCanLinkRelatedQuote(['boss'], '报价处理'), false)
  assert.equal(laborCanLinkRelatedQuote(['labor_fee_reader'], '报价处理'), false)
  assert.equal(laborCanLinkRelatedQuote(['super_admin'], '老板审核'), false)
})

test('design_dev has the same labor quoter powers as quoter', () => {
  assert.equal(hasLaborQuoterPowers(['design_dev']), true)
  assert.equal(laborCanMarkQuoterNotes(['design_dev']), true)
  assert.equal(laborCanMarkQuoterNotes(['super_admin']), false)
  assert.equal(laborActionDenial(['design_dev'], 'submit_review', '报价处理'), null)
  assert.equal(laborActionDenial(['design_dev'], 'save', '报价处理'), null)
  assert.equal(laborActionDenial(['design_dev'], 'return_to_follower', '退回报价'), null)
  assert.equal(laborActionDenial(['design_dev'], 'withdraw_review', '老板审核'), null)
  assert.equal(laborActionDenial(['design_dev'], 'approve', '老板审核'), 'labor_action_forbidden')
  assert.equal(laborActionAllowed(['design_dev'], 'update_labor', '审核通过', { actorUnionId: 'on-dev', assignedQuoterUnionId: 'on-dev' }), false)
  assert.equal(laborActionAllowed(['design_dev'], 'increase_labor', '审核通过', { actorUnionId: 'on-dev', assignedQuoterUnionId: 'on-dev' }), true)
  assert.equal(laborActionDenial(['design_dev'], 'urgent', '老板审核'), null)
})

test('urgent chip only shows on 老板审核, and re-urgent waits one hour', () => {
  assert.equal(laborIsUrgent('老板审核', '2026-09-24T08:00:00.000Z'), true)
  assert.equal(laborIsUrgent('报价处理', '2026-09-24T08:00:00.000Z'), false)
  assert.equal(laborIsUrgent('老板审核', null), false)
  assert.equal(laborUrgentTooSoon(null), false)
  assert.equal(laborUrgentTooSoon(new Date(Date.now() - 30 * 60 * 1000).toISOString()), true)
  assert.equal(laborUrgentTooSoon(new Date(Date.now() - 61 * 60 * 1000).toISOString()), false)
})
