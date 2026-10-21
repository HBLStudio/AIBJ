import assert from 'node:assert/strict'
import test from 'node:test'
import { assertProductionFieldsEditable, productionDetailFieldPermissions, productionDetailPayloadForRole } from './production-order-detail.js'

test('sales detail payload never exposes supplier and purchaser fields', () => {
  const payload = productionDetailPayloadForRole({ supplier: '供应商甲', purchaserUnionId: 'user-1', purchaserName: '采购员', sku: 'A-1' }, false)
  assert.deepEqual(payload, { sku: 'A-1' })
})

test('follower and super admin detail payload can retain supplier information', () => {
  assert.equal(productionDetailPayloadForRole({ supplier: '供应商甲' }, true).supplier, '供应商甲')
})

test('sales fields lock after assignment is submitted', () => {
  assert.deepEqual(productionDetailFieldPermissions({ salesPolicy: true, followerPolicy: true, isSuperAdmin: false, isSalesOwner: true, isAssignedFollower: false, workflowStatus: '待提交CAD' }), {
    canEditSalesFields: false,
    canEditFollowerFields: false,
  })
})

test('follower fields are editable only while confirming supplier', () => {
  const input = { salesPolicy: true, followerPolicy: true, isSuperAdmin: false, isSalesOwner: false, isAssignedFollower: true, workflowStatus: '待确认供应商' }
  assert.deepEqual(productionDetailFieldPermissions(input), { canEditSalesFields: false, canEditFollowerFields: true })
  assert.equal(productionDetailFieldPermissions({ ...input, workflowStatus: '工费确认中' }).canEditFollowerFields, false)
})

test('save service rejects either role field set after its editable stage', () => {
  const permissions = productionDetailFieldPermissions({ salesPolicy: true, followerPolicy: true, isSuperAdmin: false, isSalesOwner: true, isAssignedFollower: false, workflowStatus: '待提交CAD' })
  assert.throws(() => assertProductionFieldsEditable(permissions, true, false), { message: 'production_order_sales_fields_locked', statusCode: 409 })
  assert.throws(() => assertProductionFieldsEditable(permissions, false, true), { message: 'production_order_follower_fields_locked', statusCode: 409 })
})
