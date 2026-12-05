import assert from 'node:assert/strict'
import test from 'node:test'
import { assertProductionAttachmentsEditable, productionDetailFieldPermissions } from './production-order-detail.js'

const follower = { salesPolicy: false, followerPolicy: true, isSuperAdmin: false, isSalesOwner: false, isAssignedFollower: true }
const inProgress = ['待提交CAD', '待确认CAD', '待确认供应商', '工费确认中', '待合同下单', '待提交模具影像', '待寄回样品', '待提交样品图', '待确认样品', '待重新做判断']
const locked = ['待指派跟单员', '待确认作废', '已完成', '已作废', '', null]

test('assigned follower can edit contract fields, product images and CAD across all in-progress stages', () => {
  for (const workflowStatus of inProgress) {
    const input = { ...follower, workflowStatus }
    assert.equal(productionDetailFieldPermissions(input).canEditFollowerFields, true, workflowStatus)
    assert.equal(productionDetailFieldPermissions(input).canEditFollowerContractFields, true, workflowStatus)
    assert.doesNotThrow(() => assertProductionAttachmentsEditable(input, ['cadImages', 'productImages']), workflowStatus)
  }
})

test('follower fields, product images and CAD lock when unassigned, pending void, completed or voided', () => {
  for (const workflowStatus of locked) {
    assert.equal(productionDetailFieldPermissions({ ...follower, workflowStatus }).canEditFollowerFields, false, String(workflowStatus))
    assert.throws(() => assertProductionAttachmentsEditable({ ...follower, workflowStatus }, ['cadImages']), { message: 'production_order_attachment_locked', statusCode: 409 })
    assert.throws(() => assertProductionAttachmentsEditable({ ...follower, workflowStatus }, ['productImages']), { message: 'production_order_attachment_locked', statusCode: 409 })
  }
})

test('in-progress editing still requires assigned follower and field policy', () => {
  for (const workflowStatus of inProgress) {
    for (const denied of [{ isAssignedFollower: false }, { followerPolicy: false }]) {
      assert.equal(productionDetailFieldPermissions({ ...follower, ...denied, workflowStatus }).canEditFollowerFields, false)
      assert.throws(() => assertProductionAttachmentsEditable({ ...follower, ...denied, workflowStatus }, ['cadImages']), { statusCode: 409 })
    }
  }
})
