import assert from 'node:assert/strict'
import test from 'node:test'
import { laborFieldsSaveAllowed, laborRequirementsEditAllowed } from './labor-actions.js'

test('approved production requirements stay locked for every ordinary job, including legacy labor', () => {
  for (const role of ['quoter', 'design_dev', 'super_admin', 'boss', 'purchaser', 'follower', 'labor_fee_reader']) {
    for (const legacyLaborId of [undefined, 'old-labor']) {
      const options = { actorUnionId: 'me', assignedQuoterUnionId: 'me', legacyLaborId }
      assert.equal(laborRequirementsEditAllowed([role], '审核通过', options), false, `${role}/${legacyLaborId}`)
      assert.equal(laborFieldsSaveAllowed([role], '审核通过', ['生产要求'], options), false)
      assert.equal(laborFieldsSaveAllowed([role], '审核通过', ['生产要求', '工费'], options), false)
    }
  }
})

test('requirements keep pre-approval role and assignment rules without changing legacy amount permissions', () => {
  for (const role of ['quoter', 'design_dev', 'super_admin']) {
    for (const status of ['报价处理', '退回报价']) {
      assert.equal(laborFieldsSaveAllowed([role], status, ['生产要求']), true)
    }
    assert.equal(laborFieldsSaveAllowed([role], '审核通过', ['最终价格'], { legacyLaborId: 'old-labor' }), true)
    if (role !== 'super_admin') {
      assert.equal(laborRequirementsEditAllowed([role], '报价处理', { actorUnionId: 'me', assignedQuoterUnionId: 'other' }), false)
    }
  }
  assert.equal(laborFieldsSaveAllowed(['boss'], '老板审核', ['生产要求']), false)
  assert.equal(laborFieldsSaveAllowed(['boss'], '老板审核', ['工费']), true)
  assert.equal(laborFieldsSaveAllowed(['quoter'], '报价处理', ['工费']), true)
  assert.equal(laborFieldsSaveAllowed(['quoter'], '老板审核', ['生产要求']), false)
})
