import assert from 'node:assert/strict'
import test from 'node:test'
import { mapProductionListRow, type ProductionListRow } from './production-order-list-map.js'

const row = {
  id: 'sku-order', feishu_record_id: null, sku: 'BUSINESS', business_sku: 'BUSINESS',
  follower_sku: 'SECRET-FOLLOWER', follower_sku_present: true, payload_sku: null, quote_sku: null,
  product_images: [], payload_order_type: [], order_type: '大货', create_method: 'manual',
  workflow_status: '待确认供应商', salesperson_union_id: 'sales', handler_union_id: 'follower',
  contract_status: '未下发', created_at: '2026-11-12T00:00:00Z', list_payload: {},
} as ProductionListRow
const map = (patch: Partial<ProductionListRow> = {}, canSeeSupplier = false) => mapProductionListRow(
  { ...row, ...patch },
  { roles: new Set(canSeeSupplier ? ['order_follower'] : ['sales']), actionKeys: new Set(), unionId: 'sales', canSeeSupplier, canSeeConfirmedLaborFee: false },
)

test('hidden follower SKU exposes only a nonempty marker and never its content', () => {
  const result = map()
  assert.equal(result.followerSku, null)
  assert.equal(result.sku, 'BUSINESS')
  assert.equal(result.followerSkuHidden, true)
  assert.ok(!JSON.stringify(result).includes('SECRET-FOLLOWER'))
})

test('actual permission-filtered query row preserves its separate nonempty flag', () => {
  assert.equal(map({ follower_sku: '', follower_sku_present: true } as Partial<ProductionListRow>).followerSkuHidden, true)
})

test('missing and blank hidden SKU have no marker; literal zero is a filled SKU', () => {
  for (const follower_sku of [null, '', '  \n ']) assert.equal(map({ follower_sku, follower_sku_present: false }).followerSkuHidden, false)
  assert.equal(map({ follower_sku: '0' }).followerSkuHidden, true)
})

test('issued and changed contracts reveal follower SKU without a hidden marker', () => {
  for (const contract_status of ['已下发', '已变更']) {
    const result = map({ contract_status })
    assert.equal(result.followerSku, 'SECRET-FOLLOWER')
    assert.equal(result.followerSkuHidden, false)
  }
})

test('existing privileged reading access remains visible before ordering', () => {
  const result = map({}, true)
  assert.equal(result.followerSku, 'SECRET-FOLLOWER')
  assert.equal(result.followerSkuHidden, false)
})

test('list exposes the server recorded returned contract state for supplier editing', () => {
  assert.equal(map({ list_payload: { contractReturnPending: true } }).contractReturnPending, true)
  assert.equal(map({ list_payload: {} }).contractReturnPending, false)
})
