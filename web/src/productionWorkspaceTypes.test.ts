import assert from 'node:assert/strict'
import test from 'node:test'
import {
  defaultProductionVisibleFields,
  productionFieldById,
  productionFieldValue,
  productionFields,
  productionFollowerHidesRestrictedFields,
  productionPayloadText,
  type ProductionListRecord,
} from './productionWorkspaceTypes'

const record: ProductionListRecord = {
  id: 'po-1',
  feishuRecordId: 'rec-1',
  mabangOrder: 'MB-20261021-001',
  sku: 'MOE57-14K',
  image: '/img.png',
  productionRequirements: '耳钉',
  createMethod: 'quote_system',
  createMethodLabel: '报价系统',
  orderType: '样品',
  status: '待确认CAD',
  cadResult: null,
  sampleResult: null,
  shipped: null,
  voided: false,
  complete: false,
  handler: { unionId: 'on_h', name: '跟单甲' },
  salesperson: { unionId: 'on_s', name: '业务甲' },
  createdAt: '2026-09-24T03:04:09.000Z',
}

test('production field config includes 产品图 through 记录 ID and default visible columns', () => {
  assert.equal(productionFields[0]?.label, '产品图')
  assert.equal(productionFieldById.get('createdAt')?.label, '创建时间')
  assert.deepEqual(defaultProductionVisibleFields, ['image', 'mabangOrder', 'sku', 'productionRequirements', 'orderType', 'status', 'orderStatus', 'handler', 'createdAt'])
  assert.equal(productionFieldById.get('orderStatus')?.label, '下单状态')
  assert.equal(productionFieldById.get('mabangOrder')?.label, '马帮单号')
  assert.equal(defaultProductionVisibleFields.includes('mabangOrder'), true)
  assert.equal(productionFieldValue('mabangOrder', record), 'MB-20261021-001')
  assert.equal(productionFieldValue('sku', record), 'MOE57-14K')
  assert.equal(productionFieldValue('handler', record), '跟单甲')
  assert.equal(productionFieldValue('createMethod', record), '报价系统')
  assert.equal(productionFieldValue('recordId', record), 'rec-1')
})

test('followers hide sample result and shipment fields; payload text reads supplier', () => {
  assert.equal(productionFollowerHidesRestrictedFields(false, true), true)
  assert.equal(productionFollowerHidesRestrictedFields(true, true), false)
  assert.equal(productionFollowerHidesRestrictedFields(true, false), false)
  assert.equal(productionPayloadText({ supplier: '军盛纯银' }, 'supplier'), '军盛纯银')
  assert.equal(productionPayloadText(null, 'supplier'), '')
})
