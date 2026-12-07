import assert from 'node:assert/strict'
import test from 'node:test'
import { assertProductionAttachmentsEditable, productionDetailFieldPermissions } from './production-order-detail.js'

const follower = { salesPolicy: false, followerPolicy: true, isSuperAdmin: false, isSalesOwner: false, isAssignedFollower: true }
const beforeLabor = ['待提交CAD', '待确认CAD', '待确认供应商']
const locked = ['待指派跟单员', '工费确认中', '待合同下单', '待提交模具影像', '待寄回样品', '待提交样品图', '待确认样品', '待重新做判断', '待确认作废', '已完成', '已作废', '', null]

test('returning to follower reopens editing each time and resubmitting locks it again', () => {
  for (const workflowStatus of ['工费确认中', '待确认供应商', '工费确认中', '待确认供应商', '待合同下单']) {
    const input = { ...follower, workflowStatus }
    const editable = workflowStatus === '待确认供应商'
    assert.equal(productionDetailFieldPermissions(input).canEditFollowerFields, editable)
    if (editable) assert.doesNotThrow(() => assertProductionAttachmentsEditable(input, ['cadImages']))
    else assert.throws(() => assertProductionAttachmentsEditable(input, ['cadImages']), { statusCode: 409 })
  }
})

test('assigned follower can edit SKU, requirements and CAD throughout the pre-labor stages', () => {
  for (const workflowStatus of beforeLabor) {
    assert.equal(productionDetailFieldPermissions({ ...follower, workflowStatus }).canEditFollowerFields, true, workflowStatus)
    assert.doesNotThrow(() => assertProductionAttachmentsEditable({ ...follower, workflowStatus }, ['cadImages']), workflowStatus)
  }
})

test('follower fields and CAD lock once submitted or outside a valid pre-labor stage', () => {
  for (const workflowStatus of locked) {
    assert.equal(productionDetailFieldPermissions({ ...follower, workflowStatus }).canEditFollowerFields, false, String(workflowStatus))
    assert.throws(() => assertProductionAttachmentsEditable({ ...follower, workflowStatus }, ['cadImages']), { message: 'production_order_attachment_locked', statusCode: 409 })
  }
})

test('pre-labor editing still requires assigned follower and field policy', () => {
  for (const workflowStatus of beforeLabor) {
    for (const denied of [{ isAssignedFollower: false }, { followerPolicy: false }]) {
      assert.equal(productionDetailFieldPermissions({ ...follower, ...denied, workflowStatus }).canEditFollowerFields, false)
      assert.throws(() => assertProductionAttachmentsEditable({ ...follower, ...denied, workflowStatus }, ['cadImages']), { statusCode: 409 })
    }
  }
})
