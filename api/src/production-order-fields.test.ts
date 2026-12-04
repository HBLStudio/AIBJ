import assert from 'node:assert/strict'
import test from 'node:test'
import {
  firstProductionImage,
  mapFeishuProductionFields,
  localProductionPayloadFromFeishu,
  preservePendingProductionClockFields,
  productionListSku,
  productionListOutcome,
  productionListStatus,
  productionProcurementOrderedAtFields,
  productionUpdateFields,
  PRODUCTION_PROCUREMENT_ORDERED_AT_FIELD,
} from './production-order-fields.js'

test('maps Feishu production fields into local workflow columns', () => {
  const mapped = mapFeishuProductionFields({
    'SKU(业务提供)': 'ABC-1',
    订单类型: [{ name: '样品' }],
    业务确认CAD结果: '可生产',
    生产单是否作废: '作废',
    '业务填写（是否发货）': '未发货',
    跟单员: [{ id: 'on_follower', id_type: 'union_id' }],
    业务员: [{ id: 'on_sales', id_type: 'union_id' }],
    报价ID: 'recQuote',
  })
  assert.equal(mapped.sku, 'ABC-1')
  assert.equal(mapped.orderType, '样品')
  assert.equal(mapped.cadResult, '可生产')
  assert.equal(mapped.voidStatus, '作废')
  assert.equal(mapped.handlerUnionId, 'on_follower')
  assert.equal(mapped.salespersonUnionId, 'on_sales')
  assert.equal(mapped.origin, 'quote_system')
})

test('Feishu inbound updates preserve an immutable local foreign-currency sale snapshot', () => {
  const previous = { salePrice: 25, saleCurrency: 'USD', saleExchangeRate: 7.2, saleExchangeRateMonth: '2026-10', salePriceRmb: 180 }
  const next = localProductionPayloadFromFeishu({ '售价（RMB）': 185 }, previous)
  assert.equal(next.salePrice, 25)
  assert.equal(next.saleCurrency, 'USD')
  assert.equal(next.saleExchangeRate, 7.2)
  assert.equal(next.saleExchangeRateMonth, '2026-10')
  assert.equal(next.salePriceRmb, 180)
})

test('legacy Feishu sale prices remain CNY when no local exchange snapshot exists', () => {
  const next = localProductionPayloadFromFeishu({ '售价（RMB）': 185 }, {})
  assert.equal(next.salePrice, 185)
  assert.equal(next.saleCurrency, 'CNY')
  assert.equal(next.saleExchangeRate, 1)
  assert.equal(next.salePriceRmb, 185)
})

test('list SKU only uses SKU fields, not 生产要求 text', () => {
  assert.equal(productionListSku({}), '')
  assert.equal(productionListSku({ sku: 'MOE57-14K' }), 'MOE57-14K')
  assert.equal(productionListSku({ payloadSku: 'ABC-1' }), 'ABC-1')
  assert.equal(productionListSku({ quoteSku: 'Q-1' }), 'Q-1')
  assert.equal(productionListSku({ sku: 'BIZ-1', followerSku: 'FOLLOW-1' }), 'FOLLOW-1')
  assert.equal(productionListSku({ sku: ' BIZ-1 ', followerSku: '  ' }), 'BIZ-1')
  assert.equal(productionListSku({ payloadSku: 'DIRECT-DESIGN', followerSku: null }), 'DIRECT-DESIGN')
  assert.equal(productionListStatus({ voided: false, complete: false, cadResult: null, orderType: '样品', sampleResult: null }), '待指派跟单员')
  assert.equal(productionListStatus({ handlerUnionId: 'follower', voided: false, complete: false, cadResult: null, orderType: '样品', sampleResult: null }), '待提交CAD')
  assert.equal(productionListStatus({ createMethod: 'quote_system', workflowStatus: '待确认供应商', handlerUnionId: 'follower', voided: false, complete: false, cadResult: null, orderType: '样品', sampleResult: null }), '待提交CAD')
  assert.equal(productionListStatus({ createMethod: 'sample_to_bulk', workflowStatus: '待确认供应商', handlerUnionId: 'follower', voided: false, complete: false, cadResult: '可生产', orderType: '大货', sampleResult: null }), '待确认供应商')
  assert.equal(productionListStatus({ workflowStatus: '待确认CAD', voided: false, complete: false, cadResult: null, orderType: '样品', sampleResult: null }), '待确认CAD')
  assert.equal(productionListStatus({ workflowStatus: '待确认CAD', needsCadConfirmation: false, handlerUnionId: 'follower', voided: false, complete: false, cadResult: null, orderType: '样品', sampleResult: null }), '待确认供应商')
  assert.equal(productionListStatus({ needsCadConfirmation: false, handlerUnionId: 'follower', voided: false, complete: false, cadResult: null, orderType: '样品', sampleResult: null }), '待确认供应商')
  assert.equal(productionListStatus({ workflowStatus: '已完成', voided: false, complete: true, cadResult: null, orderType: '样品', sampleResult: '入库发货' }), '已完成')
  const completed = { workflowStatus: '已完成', voided: false, complete: true, shipped: null }
  assert.equal(productionListOutcome({ ...completed, orderType: '样品', sampleResult: '入库发货' }), '入库发货')
  assert.equal(productionListOutcome({ ...completed, orderType: '样品', sampleResult: '确认做大货' }), '已转大货')
  assert.equal(productionListOutcome({ ...completed, orderType: '串珠款', sampleResult: null }), '流程完成')
  assert.equal(productionListOutcome({ ...completed, orderType: '大货', sampleResult: null }), '流程完成')
  assert.equal(productionListOutcome({ ...completed, orderType: '大货', sampleResult: null, shipped: '已发货' }), '入库发货')
  assert.equal(productionListOutcome({ workflowStatus: '已作废', remakeResult: '确认退货', voided: true, complete: false, shipped: null, orderType: '样品', sampleResult: null }), '退货')
  assert.equal(productionListOutcome({ workflowStatus: '已作废', voided: true, complete: false, shipped: null, orderType: '样品', sampleResult: null }), '作废')
  assert.equal(productionListStatus({ workflowStatus: '待确认作废', voided: false, complete: false, cadResult: null, orderType: '样品', sampleResult: null }), '待确认作废')
  assert.equal(productionListOutcome({ workflowStatus: '待确认作废', voided: false, complete: false, shipped: null, orderType: '样品', sampleResult: null }), null)
  assert.equal(
    firstProductionImage('po-1', [{ asset_id: 'accce8dc-3606-4592-a144-a6de95520ffc', file_token: 'tok', name: 'image.png' }])?.url,
    '/api/production-workspace/po-1/images/accce8dc-3606-4592-a144-a6de95520ffc',
  )
})

test('procurement ordered-at fields write milliseconds or null', () => {
  assert.deepEqual(productionProcurementOrderedAtFields(null), { [PRODUCTION_PROCUREMENT_ORDERED_AT_FIELD]: null })
  assert.deepEqual(productionProcurementOrderedAtFields(1_726_000_000_000), { [PRODUCTION_PROCUREMENT_ORDERED_AT_FIELD]: 1_726_000_000_000 })
  assert.equal(productionProcurementOrderedAtFields(new Date('2026-09-21T02:48:00.000Z'))[PRODUCTION_PROCUREMENT_ORDERED_AT_FIELD], Date.parse('2026-09-21T02:48:00.000Z'))
})

test('pending inbound keeps local 采购下单完成的时间 when Feishu is still empty', () => {
  const previous = { fields: { 采购下单完成的时间: 1_726_000_000_000, SKU: 'A' } }
  const inbound = { fields: { SKU: 'B' }, sku: 'B' }
  const kept = preservePendingProductionClockFields(previous, inbound, true)
  assert.deepEqual(kept.fields, { SKU: 'B', 采购下单完成的时间: 1_726_000_000_000 })
  assert.equal(preservePendingProductionClockFields(previous, inbound, false).fields, inbound.fields)
  const inboundTime = preservePendingProductionClockFields(previous, { fields: { 采购下单完成的时间: 1_726_000_001_000 } }, true)
  assert.equal((inboundTime.fields as { 采购下单完成的时间: number }).采购下单完成的时间, 1_726_000_001_000)
})

test('update whitelist only includes AIBJ-owned production fields', () => {
  const fields = productionUpdateFields({
    cadResult: '重画',
    orderType: '大货',
    handlerUnionId: 'on_follower',
    bossUnionId: 'on_boss',
  })
  assert.equal(fields.业务确认CAD结果, '重画')
  assert.deepEqual(fields.订单类型, ['大货'])
  assert.deepEqual(fields.跟单员, [{ id: 'on_follower' }])
  assert.deepEqual(fields.老板, [{ id: 'on_boss' }])
  assert.equal('SKU(业务提供)' in fields, false)
  const supplier = productionUpdateFields({
    supplier: '军盛纯银',
    quoterUnionId: 'on_quoter',
    sampleReturnedAt: new Date('2026-10-09T08:00:00.000Z'),
  })
  assert.equal(supplier.供应商, '军盛纯银')
  assert.deepEqual(supplier.报价员, [{ id: 'on_quoter' }])
  assert.equal(supplier.样品寄回时间, Date.parse('2026-10-09T08:00:00.000Z'))
  const follower = productionUpdateFields({ followerSku: 'FOL-1', followerRequirements: '跟单要求', sku: 'BIZ', productionRequirements: '业务要求' })
  assert.equal(follower['SKU(跟单提供)'], 'FOL-1')
  assert.equal(follower['生产要求（跟单填写）'], '跟单要求')
  assert.equal(follower['SKU(业务提供)'], 'BIZ')
  assert.equal(follower['生产要求(业务填写)'], '业务要求')
})
