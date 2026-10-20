import assert from 'node:assert/strict'
import test from 'node:test'
import { laborFieldsSaveAllowed, laborRequirementsEditAllowed } from './labor-actions.js'

test('only quotation roles can explicitly save approved production requirements', () => {
  for (const role of ['quoter', 'design_dev', 'super_admin']) {
    assert.equal(laborRequirementsEditAllowed([role], '审核通过'), true)
    assert.equal(laborFieldsSaveAllowed([role], '审核通过', ['生产要求']), true)
    assert.equal(laborFieldsSaveAllowed([role], '审核通过', ['生产要求', '工费']), false)
  }
  for (const role of ['boss', 'purchaser', 'follower', 'labor_fee_reader']) {
    assert.equal(laborFieldsSaveAllowed([role], '审核通过', ['生产要求']), false)
  }
  assert.equal(laborFieldsSaveAllowed(['boss'], '老板审核', ['生产要求']), false)
  assert.equal(laborFieldsSaveAllowed(['boss'], '老板审核', ['工费']), true)
  assert.equal(laborFieldsSaveAllowed(['quoter'], '报价处理', ['工费']), true)
  assert.equal(laborFieldsSaveAllowed(['quoter'], '老板审核', ['生产要求']), false)
})
