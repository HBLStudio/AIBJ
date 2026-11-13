import assert from 'node:assert/strict'
import test from 'node:test'
import { laborActionAllowed, laborEditAllowed, laborRequirementsEditAllowed, canBatchUpdateLaborFinalResults } from './labor-actions.js'

const other = { actorUnionId: 'me', assignedQuoterUnionId: 'other' }

test('workspace editor saves existing labor fields across assignment and every stage, without workflow powers', () => {
  for (const status of ['报价处理', '老板审核', '审核通过', '退回报价', '退回跟单', '已完成', '已作废']) {
    assert.equal(laborEditAllowed(['workspace_editor'], status, other), true)
    assert.equal(laborRequirementsEditAllowed(['workspace_editor'], status, other), true)
    assert.equal(canBatchUpdateLaborFinalResults(['workspace_editor'], status), true)
    for (const action of ['submit_review', 'approve', 'return', 'return_to_follower', 'withdraw_review', 'withdraw_approval', 'urgent', 'update_labor', 'increase_labor']) {
      assert.equal(laborActionAllowed(['workspace_editor'], action, status, other), false, `${status}/${action}`)
    }
    assert.equal(laborEditAllowed(['workspace_reader'], status, other), false)
  }
})

test('expanded reading never grants quoter writing or workflow on another assigned record', () => {
  for (const scopeRole of ['workspace_reader', 'workspace_editor', 'labor_fee_reader']) {
    const roles = ['quoter', scopeRole]
    for (const action of ['submit_review', 'withdraw_review', 'return_to_follower', 'urgent']) {
      for (const status of ['报价处理', '老板审核', '退回报价']) {
        assert.equal(laborActionAllowed(roles, action, status, other), false, `${scopeRole}/${status}/${action}`)
      }
    }
    if (scopeRole !== 'workspace_editor') {
      assert.equal(laborEditAllowed(roles, '报价处理', other), false)
      assert.equal(laborEditAllowed(roles, '审核通过', { ...other, legacyLaborId: 'old' }), false)
      assert.equal(laborRequirementsEditAllowed(roles, '审核通过', other), false)
    }
    assert.equal(laborActionAllowed(roles, 'submit_review', '报价处理', { actorUnionId: 'me', assignedQuoterUnionId: 'me' }), true)
  }
})
