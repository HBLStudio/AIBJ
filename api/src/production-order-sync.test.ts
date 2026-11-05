import assert from 'node:assert/strict'
import test from 'node:test'
import {
  isDesignDevProductionOrder,
  productionOrderCreateFields,
  productionOrderQuoterAssigned,
  productionOrderQuoterUpdateFields,
  resolveProductionOrderUpdateFields,
} from './production-order-sync.js'

function serialized(fields: Record<string, unknown>) {
  return JSON.parse(JSON.stringify(fields)) as Record<string, unknown>
}

test('design-dev production order create omits quote id and quoter, writes supplier', () => {
  const fields = serialized(productionOrderCreateFields({
    salespersonUnionId: 'on_uploader',
    quoteFeishuRecordId: 'rec_quote',
    payload: {
      origin: 'design_dev',
      handlerId: 'on_uploader',
      sku: 'SKU-1',
      productionRequirements: '抛光',
      supplier: '供应商甲',
      orderQuantity: 12,
      remark: '加急',
    },
    sourceImages: [{ file_token: 'img' }],
    customerLogos: [],
    dxfFiles: [],
    quoteDetails: '',
  }))
  assert.equal(isDesignDevProductionOrder({ origin: 'design_dev' }), true)
  assert.equal('报价ID' in fields, false)
  assert.equal('报价员' in fields, false)
  assert.deepEqual(fields.业务员, [{ id: 'on_uploader' }])
  assert.deepEqual(fields.跟单员, [{ id: 'on_uploader' }])
  assert.equal(fields['SKU(业务提供)'], 'SKU-1')
  assert.equal(fields['SKU(跟单提供)'], 'SKU-1')
  assert.equal(fields['生产要求(业务填写)'], '抛光')
  assert.equal(fields['生产要求（跟单填写）'], '抛光')
  assert.equal(fields['下单\n数量'], 12)
  assert.equal(fields.备注, '加急')
  assert.equal(fields.供应商, '供应商甲')
  assert.equal(fields.来源, '新')
  assert.equal('CAD图' in fields, false)
  assert.deepEqual(productionOrderQuoterUpdateFields('on_uploader'), { 报价员: [{ id: 'on_uploader' }] })
})

test('production order update resolver keeps existing file tokens and text fields', async () => {
  const fields = await resolveProductionOrderUpdateFields(
    { query: async () => ({ rows: [] }) } as never,
    { FEISHU_PRODUCTION_ORDER_BASE_TOKEN: 'tok' } as never,
    { CAD图: [{ file_token: 'cad-1' }, { attachmentToken: 'cad-2' }], 客户logo: [{ attachmentToken: 'logo-1' }], 镭射DXF文件: [{ file_token: 'dxf-1' }], 'SKU(跟单提供)': 'ABC' },
  )
  assert.deepEqual(fields.CAD图, [{ file_token: 'cad-1' }, { file_token: 'cad-2' }])
  assert.equal(fields['SKU(跟单提供)'], 'ABC')
  assert.deepEqual(fields.客户logo, [{ file_token: 'logo-1' }])
  assert.deepEqual(fields.镭射DXF文件, [{ file_token: 'dxf-1' }])
})

test('quoter excel production order writes CAD and people as the uploader', () => {
  const fields = serialized(productionOrderCreateFields({
    salespersonUnionId: 'on_quoter',
    quoteFeishuRecordId: 'rec_quote',
    payload: {
      origin: 'quoter',
      handlerId: 'on_quoter',
      sku: 'GSE2690-P-7X11',
      productionRequirements: '耳钉\n材质：925纯银',
      supplier: '骏娅不锈钢饰品',
      orderQuantity: 40,
      remark: '',
    },
    sourceImages: [{ file_token: 'cad' }],
    cadImages: [{ file_token: 'cad' }],
    customerLogos: [],
    dxfFiles: [],
    quoteDetails: '',
  }))
  assert.equal(isDesignDevProductionOrder({ origin: 'quoter' }), true)
  assert.equal('报价ID' in fields, false)
  assert.equal('报价员' in fields, false)
  assert.deepEqual(fields.业务员, [{ id: 'on_quoter' }])
  assert.deepEqual(fields.跟单员, [{ id: 'on_quoter' }])
  assert.equal(fields['SKU(业务提供)'], 'GSE2690-P-7X11')
  assert.equal(fields['SKU(跟单提供)'], 'GSE2690-P-7X11')
  assert.equal(fields['生产要求(业务填写)'], '耳钉\n材质：925纯银')
  assert.equal(fields['生产要求（跟单填写）'], '耳钉\n材质：925纯银')
  assert.deepEqual(fields.CAD图, [{ file_token: 'cad' }])
  assert.deepEqual(fields.产品图片, [{ file_token: 'cad' }])
  assert.equal(fields['下单\n数量'], 40)
  assert.equal(fields.供应商, '骏娅不锈钢饰品')
})

test('regular production order create still writes quote id and skips supplier', () => {
  const fields = serialized(productionOrderCreateFields({
    salespersonUnionId: 'on_sales',
    quoteFeishuRecordId: 'rec_quote',
    payload: {
      handlerId: 'on_follow',
      sku: 'SKU-2',
      supplier: '不应写入',
    },
    sourceImages: [],
    cadImages: [{ file_token: 'quote-cad-token' }],
    customerLogos: [],
    dxfFiles: [],
    quoteDetails: '{"a":1}',
  }))
  assert.equal(isDesignDevProductionOrder({}), false)
  assert.deepEqual(fields.CAD图, [{ file_token: 'quote-cad-token' }])
  assert.equal(productionOrderQuoterAssigned({}), false)
  assert.equal(productionOrderQuoterAssigned({ quoterAssigned: true }), true)
  assert.equal(fields.报价ID, 'rec_quote')
  assert.equal(fields['SKU(业务提供)'], 'SKU-2')
  assert.equal('SKU(跟单提供)' in fields, false)
  assert.equal('生产要求（跟单填写）' in fields, false)
  assert.equal('供应商' in fields, false)
  assert.equal('报价员' in fields, false)
})

test('regular production order without a follower omits the Feishu person field', () => {
  const fields = serialized(productionOrderCreateFields({
    salespersonUnionId: 'on_sales',
    quoteFeishuRecordId: 'rec_quote',
    payload: { handlerId: null, sku: 'SKU-3' },
    sourceImages: [],
    customerLogos: [],
    dxfFiles: [],
    quoteDetails: '',
  }))
  assert.equal('跟单员' in fields, false)
})
