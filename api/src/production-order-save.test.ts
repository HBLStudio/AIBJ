import assert from 'node:assert/strict'
import test from 'node:test'
import { mergeProductionWorkspaceAttachments, productionSavePatchFields, removeProductionWorkspaceAttachments } from './production-order-save.js'

test('assignment product images append to local and both legacy snapshots without dropping originals', () => {
  for (const payload of [
    { productImages: [{ asset_id: 'old' }], fields: { 产品图片: [{ file_token: 'unused' }] } },
    { fields: { 产品图片: [{ asset_id: 'old' }] } },
    { fields: { 产品图: [{ asset_id: 'old' }] } },
  ]) {
    assert.deepEqual(mergeProductionWorkspaceAttachments(payload, { productImages: [{ asset_id: 'new' }] }).productImages, [{ asset_id: 'old' }, { asset_id: 'new' }])
  }
  assert.equal('productImages' in mergeProductionWorkspaceAttachments({}, {}), false)
})

test('new CAD uploads replace the previous CAD version', () => {
  const next = mergeProductionWorkspaceAttachments(
    { cadImages: [{ asset_id: 'old-cad' }], sampleImages: [{ asset_id: 'sample-1' }] },
    { cadImages: [{ asset_id: 'new-cad' }], sampleImages: [] },
  )
  assert.deepEqual(next.cadImages, [{ asset_id: 'new-cad' }])
  assert.deepEqual(next.sampleImages, [{ asset_id: 'sample-1' }])
})

test('saving without CAD uploads preserves the current CAD version', () => {
  const next = mergeProductionWorkspaceAttachments(
    { cadImages: [{ file_token: 'cad-1' }] },
    { cadImages: [], sampleImages: [] },
  )
  assert.deepEqual(next.cadImages, [{ file_token: 'cad-1' }])
})

test('removing attachments updates local payload and legacy field snapshots', () => {
  const payload = {
    productImages: [{ asset_id: 'keep-product' }, { file_token: 'remove-product' }],
    fields: {
      产品图片: [{ asset_id: 'keep-product' }, { file_token: 'remove-product' }],
      产品图: [{ asset_id: 'keep-product' }, { file_token: 'remove-product' }],
      客户logo: [{ file_token: 'remove-logo' }],
      镭射DXF文件: [{ file_token: 'remove-dxf' }],
    },
  }
  const result = removeProductionWorkspaceAttachments(payload, [
    { slot: 'productImages', fileToken: 'remove-product' },
    { slot: 'customerLogos', fileToken: 'remove-logo' },
    { slot: 'dxfFiles', fileToken: 'remove-dxf' },
  ])
  assert.deepEqual(result.payload.productImages, [{ asset_id: 'keep-product' }])
  assert.deepEqual((result.payload.fields as Record<string, unknown>).产品图片, [{ asset_id: 'keep-product' }])
  assert.deepEqual((result.payload.fields as Record<string, unknown>).产品图, [{ asset_id: 'keep-product' }])
  assert.deepEqual((result.payload.fields as Record<string, unknown>).客户logo, [])
  assert.deepEqual((result.payload.fields as Record<string, unknown>).镭射DXF文件, [])
  assert.equal((result.removedBySlot.productImages ?? []).length, 1)
})

test('removing a stale attachment token conflicts instead of silently changing another file', () => {
  assert.throws(() => removeProductionWorkspaceAttachments({ productImages: [{ asset_id: 'current' }] }, [
    { slot: 'productImages', fileToken: 'stale' },
  ]), { statusCode: 409, message: 'production_order_attachment_missing' })
})

test('CAD removal reads the legacy CAD field snapshot when the local list is absent', () => {
  const result = removeProductionWorkspaceAttachments({ fields: { CAD图: [{ file_token: 'old-cad' }] } }, [
    { slot: 'cadImages', fileToken: 'old-cad' },
  ])
  assert.deepEqual(result.payload.cadImages, [])
  assert.deepEqual((result.payload.fields as Record<string, unknown>).CAD图, [])
})

test('sample uploads continue to append to existing sample media', () => {
  const next = mergeProductionWorkspaceAttachments(
    { sampleImages: [{ asset_id: 'sample-1' }] },
    { cadImages: [], sampleImages: [{ asset_id: 'sample-2' }] },
  )
  assert.deepEqual(next.sampleImages, [{ asset_id: 'sample-1' }, { asset_id: 'sample-2' }])
})

test('final confirmation uploads append without dropping previous images', () => {
  const next = mergeProductionWorkspaceAttachments(
    { finalConfirmationImages: [{ asset_id: 'final-1' }] },
    { finalConfirmationImages: [{ asset_id: 'final-2' }] },
  )
  assert.deepEqual(next.finalConfirmationImages, [{ asset_id: 'final-1' }, { asset_id: 'final-2' }])
})

test('follower save only writes 跟单 SKU and requirements', () => {
  const patch = productionSavePatchFields({
    canSales: false,
    canFollow: true,
    sku: 'BIZ',
    productionRequirements: '业务要求',
    followerSku: 'FOL-1',
    followerRequirements: '跟单要求',
  })
  assert.equal(patch.payload.sku, undefined)
  assert.equal(patch.payload.followerSku, 'FOL-1')
  assert.equal(patch.payload.followerRequirements, '跟单要求')
  assert.equal(patch.fields['SKU(跟单提供)'], 'FOL-1')
  assert.equal(patch.fields['生产要求（跟单填写）'], '跟单要求')
  assert.equal('SKU(业务提供)' in patch.fields, false)
})

test('sales save only writes 业务 SKU and requirements', () => {
  const patch = productionSavePatchFields({
    canSales: true,
    canFollow: false,
    sku: 'BIZ',
    productionRequirements: '业务要求',
    followerSku: 'FOL-1',
    followerRequirements: '跟单要求',
  })
  assert.equal(patch.payload.sku, 'BIZ')
  assert.equal(patch.payload.followerSku, undefined)
  assert.equal(patch.fields['SKU(业务提供)'], 'BIZ')
  assert.equal(patch.fields['生产要求(业务填写)'], '业务要求')
  assert.equal('SKU(跟单提供)' in patch.fields, false)
})

test('super admin save writes both sides', () => {
  const patch = productionSavePatchFields({
    canSales: true,
    canFollow: true,
    sku: 'BIZ',
    followerSku: 'FOL-1',
  })
  assert.equal(patch.fields['SKU(业务提供)'], 'BIZ')
  assert.equal(patch.fields['SKU(跟单提供)'], 'FOL-1')
})
