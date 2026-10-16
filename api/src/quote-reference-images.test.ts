import assert from 'node:assert/strict'
import test from 'node:test'
import { findReferenceImageAssets, findReferenceImageDownload, findReferenceImageSource, firstReferenceImageDownload, isReferenceAssetId } from './quote-reference-images.js'

test('extracts stone images stored with attachmentToken', () => {
  const payload = {
    fields: {
      图片: [{ name: 'stone.png', attachmentToken: 'att_stone_1', type: 'image/png' }],
    },
  }
  assert.deepEqual(findReferenceImageSource(payload), { token: 'att_stone_1' })
  assert.deepEqual(findReferenceImageAssets(payload), [{
    token: 'att_stone_1',
    label: '图片',
    name: 'stone.png',
  }])
  assert.deepEqual(findReferenceImageDownload(payload, 'att_stone_1'), { token: 'att_stone_1' })
})

test('keeps bitable extra for media download and ignores blank extra', () => {
  const payload = {
    fields: {
      图片: [{ name: 'stone.png', attachmentToken: 'att_stone_1', extra: 'bitable-extra', type: 'image/png' }],
    },
  }
  assert.deepEqual(findReferenceImageAssets(payload), [{
    token: 'att_stone_1',
    label: '图片',
    name: 'stone.png',
    extra: 'bitable-extra',
  }])
  assert.deepEqual(findReferenceImageDownload(payload, 'att_stone_1'), { token: 'att_stone_1', extra: 'bitable-extra' })
  assert.equal(findReferenceImageDownload(payload, 'missing'), null)
  assert.deepEqual(findReferenceImageAssets({
    fields: { 图片: [{ name: 'stone.png', file_token: 'file-1', extra: '  ' }] },
  }), [{ token: 'file-1', label: '图片', name: 'stone.png' }])
})

test('reads locally saved asset_id as a first image source', () => {
  const payload = {
    fields: {
      图片: [{ name: 'local.png', asset_id: '11111111-1111-4111-8111-111111111111', type: 'image/png' }],
    },
  }
  assert.deepEqual(findReferenceImageSource(payload), { assetId: '11111111-1111-4111-8111-111111111111' })
  assert.equal(isReferenceAssetId('11111111-1111-4111-8111-111111111111'), true)
  assert.equal(isReferenceAssetId('GAD7breWcoy76fxz2EAcmq0Hnod'), false)
})

test('extracts locally saved reference images stored with asset_id', () => {
  const payload = {
    fields: {
      图片: [{ name: 'local.png', asset_id: '11111111-1111-4111-8111-111111111111' }],
    },
  }
  assert.deepEqual(findReferenceImageAssets(payload), [{
    assetId: '11111111-1111-4111-8111-111111111111',
    label: '图片',
    name: 'local.png',
  }])
  assert.deepEqual(
    findReferenceImageDownload(payload, '11111111-1111-4111-8111-111111111111'),
    { assetId: '11111111-1111-4111-8111-111111111111' },
  )
  assert.deepEqual(
    firstReferenceImageDownload(payload),
    { assetId: '11111111-1111-4111-8111-111111111111' },
  )
})
