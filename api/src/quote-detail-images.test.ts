import assert from 'node:assert/strict'
import test from 'node:test'
import { applyReferenceImagesToDetailRows } from './quote-detail-images.js'
import type { QuoteDetailRow } from './quote-detail-rows.js'

const stoneRow = (imageUrl?: string): QuoteDetailRow => ({
  id: 'ai:石头明细:0',
  groupKey: '石头明细',
  sourceType: 'reference',
  referenceBusinessId: 'ST-00682',
  referenceCategory: '石头表',
  auxiliaryInfo: '石头材质：莫桑；石头形状：圆形尖底',
  ...(imageUrl ? { imageUrl } : {}),
  unitPrice: '',
  quantity: '1',
  subtotal: '',
  note: '',
})

test('replaces stale stone image urls with the catalog image', () => {
  const catalogs = new Map([
    ['莫桑\u0000圆形尖底', {
      businessId: 'XZ-0035',
      payload: { fields: { 图片: [{ asset_id: 'd8180967-4d73-443e-aa6b-b5519df36e74', name: 'zircon_002.png' }] } },
      fields: { 图片: [{ asset_id: 'd8180967-4d73-443e-aa6b-b5519df36e74', name: 'zircon_002.png' }] },
    }],
  ])
  const records = new Map([
    ['石头表:ST-00682', {
      businessId: 'ST-00682',
      payload: { fields: { 石头材质: ['莫桑'], 石头形状: ['圆形尖底'], 图片: [] } },
    }],
  ])
  const [row] = applyReferenceImagesToDetailRows(
    [stoneRow('/api/reference-records/%E7%9F%B3%E5%A4%B4%E8%A1%A8/ST-00682/images/GAD7breWcoy76fxz2EAcmq0Hnod')],
    records,
    catalogs,
  )
  assert.equal(
    row?.imageUrl,
    '/api/reference-records/%E7%9F%B3%E5%A4%B4%E6%9D%90%E8%B4%A8%E5%BD%A2%E7%8A%B6%E8%A1%A8/XZ-0035/images/d8180967-4d73-443e-aa6b-b5519df36e74',
  )
})

test('drops a stale image url when the reference no longer has an image', () => {
  const records = new Map([
    ['石头表:ST-00682', {
      businessId: 'ST-00682',
      payload: { fields: { 石头材质: ['莫桑'], 石头形状: ['圆形尖底'], 图片: [] } },
    }],
  ])
  const [row] = applyReferenceImagesToDetailRows(
    [stoneRow('/api/reference-records/%E7%9F%B3%E5%A4%B4%E8%A1%A8/ST-00682/images/old-token')],
    records,
    new Map(),
  )
  assert.equal(row?.imageUrl, undefined)
})
