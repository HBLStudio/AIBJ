import assert from 'node:assert/strict'
import test from 'node:test'
import {
  collectReferenceImageTokens,
  mostCommonImageValue,
  rewriteReferenceImageFields,
  sameReferenceImages,
} from './reference-image-localize.js'

test('collects unique Feishu tokens and rewrites them to local assets', () => {
  const fields = {
    图片: [{ file_token: 'tok-a', extra: 'ex', name: 'a.png', type: 'image' }],
    实物图片: [{ fileToken: 'tok-b', name: 'b.png' }],
    备注: 'not-an-image',
  }
  assert.deepEqual(collectReferenceImageTokens(fields), [
    { token: 'tok-a', extra: 'ex', name: 'a.png' },
    { token: 'tok-b', extra: undefined, name: 'b.png' },
  ])
  const rewritten = rewriteReferenceImageFields(fields, new Map([
    ['tok-a\nex', { asset_id: 'asset-a', name: 'a.png', content_type: 'image/png' }],
    ['tok-b', { asset_id: 'asset-b', name: 'b.png', content_type: 'image/png' }],
  ]))
  assert.deepEqual(rewritten.图片, [{ asset_id: 'asset-a', name: 'a.png', content_type: 'image/png' }])
  assert.deepEqual(rewritten.实物图片, [{ asset_id: 'asset-b', name: 'b.png', content_type: 'image/png' }])
  assert.equal(rewritten.备注, 'not-an-image')
})

test('picks the most common image value and compares identities', () => {
  const generic = [{ asset_id: 'g1' }]
  const custom = [{ asset_id: 'c1' }]
  assert.deepEqual(mostCommonImageValue([generic, generic, custom, []]), generic)
  assert.equal(sameReferenceImages(generic, [{ asset_id: 'g1' }]), true)
  assert.equal(sameReferenceImages(generic, custom), false)
  assert.equal(sameReferenceImages([], generic), false)
})
