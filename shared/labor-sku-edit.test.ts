import assert from 'node:assert/strict'
import test from 'node:test'
import { laborFieldsSaveAllowed, laborSkuEditAllowed } from './labor-actions.js'

test('laborSkuEditAllowed restricts SKU editing to direct design-dev entries in editable quoter statuses', () => {
  const mineDirect = { actorUnionId: 'on-dev-1', assignedQuoterUnionId: 'on-dev-1', directDesignDevEntry: true }
  const otherDirect = { actorUnionId: 'on-dev-2', assignedQuoterUnionId: 'on-dev-1', directDesignDevEntry: true }
  const mineNonDirect = { actorUnionId: 'on-dev-1', assignedQuoterUnionId: 'on-dev-1', directDesignDevEntry: false }

  for (const status of ['报价处理', '退回报价']) {
    assert.equal(laborSkuEditAllowed(['design_dev'], status, mineDirect), true, `design_dev ${status}`)
    assert.equal(laborFieldsSaveAllowed(['design_dev'], status, ['SKU'], mineDirect), true)
    assert.equal(laborFieldsSaveAllowed(['design_dev'], status, ['SKU', '克重'], mineDirect), true)

    assert.equal(laborSkuEditAllowed(['design_dev'], status, otherDirect), false, `other design_dev ${status}`)
    assert.equal(laborFieldsSaveAllowed(['design_dev'], status, ['SKU'], otherDirect), false)

    assert.equal(laborSkuEditAllowed(['design_dev'], status, mineNonDirect), false, `non-direct ${status}`)
    assert.equal(laborFieldsSaveAllowed(['design_dev'], status, ['SKU'], mineNonDirect), false)
    assert.equal(laborFieldsSaveAllowed(['design_dev'], status, ['SKU', '克重'], mineNonDirect), false)

    assert.equal(laborSkuEditAllowed(['quoter'], status, mineDirect), false, `quoter ${status}`)
    assert.equal(laborFieldsSaveAllowed(['quoter'], status, ['SKU'], mineDirect), false)

    assert.equal(laborSkuEditAllowed(['boss'], status, mineDirect), false, `boss ${status}`)
    assert.equal(laborSkuEditAllowed(['labor_fee_reader'], status, mineDirect), false)
    assert.equal(laborSkuEditAllowed(['workspace_reader'], status, mineDirect), false)

    assert.equal(laborSkuEditAllowed(['super_admin'], status, mineDirect), true, `super_admin ${status}`)
    assert.equal(laborSkuEditAllowed(['workspace_editor'], status, mineDirect), true, `workspace_editor ${status}`)
    assert.equal(laborSkuEditAllowed(['super_admin'], status, mineNonDirect), false)
    assert.equal(laborSkuEditAllowed(['workspace_editor'], status, mineNonDirect), false)
  }

  for (const status of ['老板审核', '审核通过', '退回跟单']) {
    for (const role of ['design_dev', 'quoter', 'boss', 'super_admin', 'workspace_editor']) {
      assert.equal(laborSkuEditAllowed([role], status, mineDirect), false, `${role} ${status}`)
      assert.equal(laborFieldsSaveAllowed([role], status, ['SKU'], mineDirect), false, `${role} ${status}`)
    }
  }
})
