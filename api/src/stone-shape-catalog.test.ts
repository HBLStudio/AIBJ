import assert from 'node:assert/strict'
import test from 'node:test'
import {
  hasCustomStoneImages,
  overlayStoneCatalogImages,
  stoneShapePair,
  stoneShapePairKey,
} from '../../shared/stone-shape-catalog.js'
import { currentReferenceImageUrl, overlayStoneRecordImages, resolveReferenceImageDownload } from './stone-shape-catalog.js'

test('pair key requires both material and shape', () => {
  assert.deepEqual(stoneShapePair({ 石头材质: ['锆石'], 石头形状: ['圆形'] }), { material: '锆石', shape: '圆形' })
  assert.equal(stoneShapePairKey({ 石头材质: '锆石', 石头形状: '圆形' }), '锆石\u0000圆形')
  assert.equal(stoneShapePairKey({ 石头材质: '锆石' }), '')
  assert.equal(stoneShapePairKey({ 石头形状: '圆形' }), '')
})

test('custom stone images win over generic catalog images', () => {
  const custom = [{ asset_id: 'row-1', name: 'custom.png' }]
  const generic = [{ asset_id: 'generic-1', name: 'round.png' }]
  assert.equal(hasCustomStoneImages({ 图片: custom }), true)
  assert.equal(hasCustomStoneImages({ 图片: [] }), false)
  assert.deepEqual(overlayStoneCatalogImages({ 图片: custom }, { 图片: generic }), custom)
  assert.deepEqual(overlayStoneCatalogImages({ 图片: [] }, { 图片: generic }), generic)
  assert.deepEqual(overlayStoneCatalogImages({ 图片: [] }, null), [])
})

test('public stone records overlay catalog image urls when the row has no custom images', () => {
  const catalogs = new Map([
    ['锆石\u0000圆形', {
      businessId: 'XZ-0001',
      payload: { fields: { 图片: [{ asset_id: 'generic-1', name: 'round.png' }] } },
      fields: { 图片: [{ asset_id: 'generic-1', name: 'round.png' }] },
    }],
  ])
  const inherited = overlayStoneRecordImages(
    { images: [] as Array<{ id?: string; label: string; name: string; url: string }> },
    { fields: { 石头材质: ['锆石'], 石头形状: ['圆形'], 图片: [] } },
    catalogs,
  )
  assert.equal(inherited.images[0]?.url, '/api/reference-records/%E7%9F%B3%E5%A4%B4%E6%9D%90%E8%B4%A8%E5%BD%A2%E7%8A%B6%E8%A1%A8/XZ-0001/images/generic-1')
  const custom = overlayStoneRecordImages(
    { images: [{ label: '图片', name: 'custom.png', url: '/stone/custom' }] },
    { fields: { 石头材质: ['锆石'], 石头形状: ['圆形'], 图片: [{ asset_id: 'row-1' }] } },
    catalogs,
  )
  assert.equal(custom.images[0]?.url, '/stone/custom')
})

test('current stone image url uses the catalog when the row has no custom images', () => {
  const catalogs = new Map([
    ['莫桑\u0000圆形尖底', {
      businessId: 'XZ-0035',
      payload: { fields: { 图片: [{ asset_id: 'd8180967-4d73-443e-aa6b-b5519df36e74', name: 'zircon_002.png' }] } },
      fields: { 图片: [{ asset_id: 'd8180967-4d73-443e-aa6b-b5519df36e74', name: 'zircon_002.png' }] },
    }],
  ])
  assert.equal(
    currentReferenceImageUrl('石头表', 'ST-00682', { fields: { 石头材质: ['莫桑'], 石头形状: ['圆形尖底'], 图片: [] } }, catalogs),
    '/api/reference-records/%E7%9F%B3%E5%A4%B4%E6%9D%90%E8%B4%A8%E5%BD%A2%E7%8A%B6%E8%A1%A8/XZ-0035/images/d8180967-4d73-443e-aa6b-b5519df36e74',
  )
})

test('reference image proxy falls back to the stone catalog for stale Feishu tokens', async () => {
  const pool = {
    query: async (_sql: string, params: unknown[]) => {
      if (params?.[0] === '石头表') {
        return { rows: [{ payload: { fields: { 石头材质: ['莫桑'], 石头形状: ['圆形尖底'], 图片: [] } } }] }
      }
      return {
        rows: [{
          business_id: 'XZ-0035',
          payload: { fields: { 石头材质: ['莫桑'], 石头形状: ['圆形尖底'], 图片: [{ asset_id: 'd8180967-4d73-443e-aa6b-b5519df36e74', name: 'zircon_002.png' }] } },
        }],
      }
    },
  } as never
  const resolved = await resolveReferenceImageDownload(pool, '石头表', 'ST-00682', 'GAD7breWcoy76fxz2EAcmq0Hnod')
  assert.deepEqual(resolved, {
    category: '石头材质形状表',
    businessId: 'XZ-0035',
    download: { assetId: 'd8180967-4d73-443e-aa6b-b5519df36e74' },
  })
})

test('reference image proxy maps stale Feishu tokens to the localized asset on the same record', async () => {
  const pool = {
    query: async () => ({
      rows: [{ payload: { fields: { 图片: [{ asset_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: 'acc.png' }] } } }],
    }),
  } as never
  const resolved = await resolveReferenceImageDownload(pool, '配件表', 'PJ-S925-0419', 'MICHbAhvBo5UYDxpoNLcgjqknCg')
  assert.deepEqual(resolved, {
    category: '配件表',
    businessId: 'PJ-S925-0419',
    download: { assetId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
  })
})

test('reference image proxy does not invent an image for an unknown asset id', async () => {
  const pool = {
    query: async () => ({
      rows: [{ payload: { fields: { 图片: [{ asset_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }] } } }],
    }),
  } as never
  const resolved = await resolveReferenceImageDownload(pool, '配件表', 'PJ-S925-0419', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')
  assert.equal(resolved, null)
})
