import assert from 'node:assert/strict'
import test from 'node:test'
import { productionListActionAllowed, productionRowActions } from './productionRowAction'

const record = { status: '工费确认中', orderType: '样品', complete: false, voided: false, actions: ['return_to_step', 'withdraw_submission'] }

test('labor row exposes only follower withdrawal even when stale actions contain generic return', () => {
  assert.equal(productionRowActions(record).return, null)
  assert.equal(productionListActionAllowed(record, 'return_to_step'), false)
  assert.equal(productionRowActions(record).withdraw?.action, 'withdraw_submission')
})

test('only the CAD submission row exposes return for business reassignment', () => {
  for (const status of ['待确认CAD', '待确认供应商', '待合同下单', '待提交模具影像', '待确认模具影像', '待提交样品图', '待确认样品', '待重新做判断']) {
    assert.equal(productionRowActions({ ...record, status }).return, null, status)
  }
  assert.deepEqual(productionRowActions({ ...record, status: '待提交CAD' }).return, { action: 'return_to_step', label: '退回给业务员重新指派跟单' })
})
