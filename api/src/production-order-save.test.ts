import assert from 'node:assert/strict'
import test from 'node:test'
import { mergeProductionWorkspaceAttachments, productionSavePatchFields } from './production-order-save.js'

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

test('sample uploads continue to append to existing sample media', () => {
  const next = mergeProductionWorkspaceAttachments(
    { sampleImages: [{ asset_id: 'sample-1' }] },
    { cadImages: [], sampleImages: [{ asset_id: 'sample-2' }] },
  )
  assert.deepEqual(next.sampleImages, [{ asset_id: 'sample-1' }, { asset_id: 'sample-2' }])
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
