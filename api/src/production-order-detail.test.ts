import assert from 'node:assert/strict'
import test from 'node:test'
import { assertProductionAttachmentsEditable, assertProductionFieldsEditable, assertProductionFollowerFieldsRequired, productionDetailActionCapabilities, productionDetailFieldPermissions, productionDetailPayloadForRole } from './production-order-detail.js'

test('workflow action capability requires record assignment unless the actor is a super admin', () => {
  assert.deepEqual(productionDetailActionCapabilities({ isSuperAdmin: false, isSalesOwner: false, isAssignedFollower: false }), { canSales: false, canFollow: false })
  assert.deepEqual(productionDetailActionCapabilities({ isSuperAdmin: false, isSalesOwner: true, isAssignedFollower: false }), { canSales: true, canFollow: false })
  assert.deepEqual(productionDetailActionCapabilities({ isSuperAdmin: false, isSalesOwner: false, isAssignedFollower: true }), { canSales: false, canFollow: true })
  assert.deepEqual(productionDetailActionCapabilities({ isSuperAdmin: true, isSalesOwner: false, isAssignedFollower: false }), { canSales: true, canFollow: true })
})

test('sales detail payload never exposes supplier and purchaser fields', () => {
  const payload = productionDetailPayloadForRole({ supplier: '供应商甲', purchaserUnionId: 'user-1', purchaserName: '采购员', sku: 'A-1' }, false)
  assert.deepEqual(payload, { sku: 'A-1' })
})

test('non-quoter detail payload removes creation labor fee without mutating stored data', () => {
  const original = { confirmedLaborFee: 6.5, supplierUnitPrice: 5, fields: { 确认工费: 6.5, remark: 'preserve' } }
  const hidden = productionDetailPayloadForRole(original, true, true, false)
  assert.equal(Object.hasOwn(hidden, 'confirmedLaborFee'), false)
  assert.equal(Object.hasOwn(hidden.fields as object, '确认工费'), false)
  assert.equal(hidden.supplierUnitPrice, 5)
  assert.equal(original.confirmedLaborFee, 6.5)
  assert.equal(original.fields.确认工费, 6.5)
})

test('sales detail payload hides follower SKU until procurement is complete', () => {
  const hidden = productionDetailPayloadForRole({ followerSku: 'FOLLOW-1', followerRequirements: '跟单要求' }, false, false)
  assert.deepEqual(hidden, { followerRequirements: '跟单要求' })
  assert.equal(productionDetailPayloadForRole({ followerSku: 'FOLLOW-1' }, false, true).followerSku, 'FOLLOW-1')
})

test('follower and super admin detail payload can retain supplier information', () => {
  assert.equal(productionDetailPayloadForRole({ supplier: '供应商甲' }, true).supplier, '供应商甲')
})

test('sales fields lock after assignment is submitted', () => {
  assert.deepEqual(productionDetailFieldPermissions({ salesPolicy: true, followerPolicy: true, isSuperAdmin: false, isSalesOwner: true, isAssignedFollower: false, workflowStatus: '待提交CAD' }), {
    canEditSalesFields: false,
    canEditFollowerFields: false,
    canEditFollowerContractFields: false,
  })
})

test('follower fields and contract fields are editable across in-progress stages and lock when closed', () => {
  const input = { salesPolicy: true, followerPolicy: true, isSuperAdmin: false, isSalesOwner: false, isAssignedFollower: true, workflowStatus: '待确认供应商' }
  assert.deepEqual(productionDetailFieldPermissions(input), { canEditSalesFields: false, canEditFollowerFields: true, canEditFollowerContractFields: true })
  assert.equal(productionDetailFieldPermissions({ ...input, workflowStatus: '工费确认中' }).canEditFollowerFields, true)
  assert.equal(productionDetailFieldPermissions({ ...input, workflowStatus: '工费确认中' }).canEditFollowerContractFields, true)
  assert.equal(productionDetailFieldPermissions({ ...input, workflowStatus: '已完成' }).canEditFollowerFields, false)
  assert.equal(productionDetailFieldPermissions({ ...input, workflowStatus: '结单待审核' }).canEditFollowerFields, false)
  assert.equal(productionDetailFieldPermissions({ ...input, workflowStatus: '结单待审核' }).canEditFollowerContractFields, false)
  assert.equal(productionDetailFieldPermissions({ ...input, workflowStatus: '已结单' }).canEditFollowerFields, false)
  assert.equal(productionDetailFieldPermissions({ ...input, workflowStatus: '已结单' }).canEditFollowerContractFields, false)
  assert.equal(productionDetailFieldPermissions({ ...input, workflowStatus: '已作废' }).canEditFollowerFields, false)
})

test('super administrator obeys business stages and in-progress follower editing stages', () => {
  const input = { salesPolicy: true, followerPolicy: true, isSuperAdmin: true, isSalesOwner: false, isAssignedFollower: false }
  for (const [workflowStatus, sales, follower] of [
    ['待指派跟单员', true, false],
    ['待提交CAD', false, true],
    ['待确认CAD', false, true],
    ['待确认供应商', false, true],
    ['工费确认中', false, true],
    ['待合同下单', false, true],
    ['已完成', false, false],
    ['结单待审核', false, false],
    ['已结单', false, false],
    ['已作废', false, false],
    ['退货', false, false],
  ] as const) {
    const permissions = productionDetailFieldPermissions({ ...input, workflowStatus })
    assert.deepEqual(permissions, { canEditSalesFields: sales, canEditFollowerFields: follower, canEditFollowerContractFields: follower }, workflowStatus)
    if (!sales) assert.throws(() => assertProductionFieldsEditable(permissions, true, false), { statusCode: 409 })
    if (!follower) assert.throws(() => assertProductionFieldsEditable(permissions, false, true), { statusCode: 409 })
  }
  assert.equal(productionDetailFieldPermissions({ ...input, salesPolicy: false, workflowStatus: '待指派跟单员' }).canEditSalesFields, false)
  assert.equal(productionDetailFieldPermissions({ ...input, followerPolicy: false, workflowStatus: '待提交CAD' }).canEditFollowerFields, false)
})

test('follower fields become required when confirming supplier', () => {
  assert.throws(() => assertProductionFollowerFieldsRequired({}), { message: 'production_order_follower_sku_required', statusCode: 400 })
  assert.throws(() => assertProductionFollowerFieldsRequired({ followerSku: 'FOLLOW-1' }), { message: 'production_order_follower_requirements_required', statusCode: 400 })
  assert.doesNotThrow(() => assertProductionFollowerFieldsRequired({ followerSku: 'FOLLOW-1', followerRequirements: '跟单要求' }))
})

test('follower field validation accepts legacy Feishu payload keys', () => {
  assert.doesNotThrow(() => assertProductionFollowerFieldsRequired({ fields: { 'SKU(跟单提供)': 'FOLLOW-1', '生产要求（跟单填写）': '跟单要求' } }))
})

test('save service rejects either role field set after its editable stage', () => {
  const permissions = productionDetailFieldPermissions({ salesPolicy: true, followerPolicy: true, isSuperAdmin: false, isSalesOwner: true, isAssignedFollower: false, workflowStatus: '待提交CAD' })
  assert.throws(() => assertProductionFieldsEditable(permissions, true, false), { message: 'production_order_sales_fields_locked', statusCode: 409 })
  assert.throws(() => assertProductionFieldsEditable(permissions, false, true), { message: 'production_order_follower_fields_locked', statusCode: 409 })
})

test('assigned follower can upload product images and CAD across in-progress stages but not when closed', () => {
  const input = { followerPolicy: true, isSuperAdmin: false, isAssignedFollower: true, workflowStatus: '待提交CAD' }
  assert.doesNotThrow(() => assertProductionAttachmentsEditable(input, ['cadImages', 'productImages']))
  assert.throws(() => assertProductionAttachmentsEditable(input, ['sampleImages']), { message: 'production_order_attachment_locked', statusCode: 409 })
  assert.doesNotThrow(() => assertProductionAttachmentsEditable({ ...input, workflowStatus: '待确认供应商' }, ['cadImages', 'productImages']))
  assert.doesNotThrow(() => assertProductionAttachmentsEditable({ ...input, workflowStatus: '工费确认中' }, ['cadImages', 'productImages']))
  assert.throws(() => assertProductionAttachmentsEditable({ ...input, workflowStatus: '已完成' }, ['cadImages']), { message: 'production_order_attachment_locked', statusCode: 409 })
  assert.throws(() => assertProductionAttachmentsEditable({ ...input, workflowStatus: '结单待审核' }, ['cadImages']), { message: 'production_order_attachment_locked', statusCode: 409 })
  assert.throws(() => assertProductionAttachmentsEditable({ ...input, workflowStatus: '已结单' }, ['productImages']), { message: 'production_order_attachment_locked', statusCode: 409 })
  assert.throws(() => assertProductionAttachmentsEditable({ ...input, workflowStatus: '已作废' }, ['productImages']), { message: 'production_order_attachment_locked', statusCode: 409 })
})

test('assigned follower can maintain final confirmation images at every workflow stage', () => {
  const input = { followerPolicy: true, isSuperAdmin: false, isAssignedFollower: true, workflowStatus: '待确认样品' as string | null }
  for (const workflowStatus of ['待指派跟单员', '待确认供应商', '工费确认中', '已完成', '已作废', null]) {
    assert.doesNotThrow(() => assertProductionAttachmentsEditable({ ...input, workflowStatus }, ['finalConfirmationImages']), workflowStatus ?? 'null status')
  }
  assert.throws(() => assertProductionAttachmentsEditable({ ...input, isAssignedFollower: false }, ['finalConfirmationImages']), { message: 'production_order_attachment_locked', statusCode: 409 })
  assert.throws(() => assertProductionAttachmentsEditable({ ...input, followerPolicy: false }, ['finalConfirmationImages']), { message: 'production_order_attachment_locked', statusCode: 409 })
  assert.throws(() => assertProductionAttachmentsEditable({ ...input, workflowStatus: '已完成' }, ['cadImages']), { message: 'production_order_attachment_locked', statusCode: 409 })
})
