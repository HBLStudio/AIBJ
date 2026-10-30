import assert from 'node:assert/strict'
import test from 'node:test'
import { assignmentDetailsSchema, buildAssignmentDetailsPatch } from './production-assignment-details.js'
import { assertProductionAttachmentsEditable } from './production-order-detail.js'
import { productionImageKeys } from './production-order-fields.js'

test('historical sample and mold attachments are valid only on their owning production order', () => {
  const keys = productionImageKeys({ fields: { 样品实物图: [{ file_token: 'sample-history' }], 模具影像: [{ file_token: 'mold-history' }] } })
  assert.equal(keys.has('sample-history'), true)
  assert.equal(keys.has('mold-history'), true)
  assert.equal(keys.has('unrelated-file'), false)
  assert.equal(productionImageKeys({}).has('sample-history'), false)
})

test('assignment saves all optional business details and RMB sale snapshot', async () => {
  const input = assignmentDetailsSchema.parse({ mabangOrder: ' MB-01 ', expectedQuantity: '250', salePrice: '12.5', saleCurrency: 'USD', customerVersionFee: '0', remark: '客户备注' })
  const patch = await buildAssignmentDetailsPatch(input, {}, new Date('2026-10-01'), { query: async () => ({ rows: [{ rate_to_rmb: '7.2' }] }) } as never)
  assert.deepEqual(patch.payload, { mabangOrder: 'MB-01', expectedQuantity: 250, salePrice: 12.5, saleCurrency: 'USD', saleExchangeRate: 7.2, saleExchangeRateMonth: '2026-10', salePriceRmb: 90, customerVersionFee: 0, remark: '客户备注' })
  assert.deepEqual(patch.fields, { 马帮订单: 'MB-01', 预计大货数量: 250, '售价（RMB）': 90, '收取客户的版费（RMB）': 0, 备注: '客户备注' })
})

test('assignment optional numbers preserve zero, allow clearing, and reject invalid values', async () => {
  for (const field of ['salePrice', 'expectedQuantity', 'customerVersionFee']) {
    for (const value of ['-1', 'NaN', 'Infinity', -1]) assert.equal(assignmentDetailsSchema.safeParse({ [field]: value }).success, false)
  }
  assert.equal(assignmentDetailsSchema.safeParse({ saleCurrency: 'invalid' }).success, false)
  const patch = await buildAssignmentDetailsPatch(assignmentDetailsSchema.parse({ salePrice: '', expectedQuantity: '0', customerVersionFee: '' }), { saleCurrency: 'EUR' }, new Date(), { query: async () => { throw new Error('must not query') } } as never)
  assert.equal(patch.payload.salePrice, null)
  assert.equal(patch.payload.expectedQuantity, 0)
  assert.equal(patch.payload.customerVersionFee, null)
  assert.equal(patch.payload.salePriceRmb, null)
})

test('non-price edits preserve the existing sale exchange snapshot', async () => {
  const patch = await buildAssignmentDetailsPatch({ remark: '更新备注' }, { salePrice: 20, saleCurrency: 'USD', saleExchangeRate: 7 }, new Date(), { query: async () => { throw new Error('must not query') } } as never)
  assert.deepEqual(patch.payload, { remark: '更新备注' })
})

test('unchanged sale edits retain the stored monthly conversion snapshot', async () => {
  const previous = { salePrice: 20, saleCurrency: 'USD', saleExchangeRate: 7.2, salePriceRmb: 144, saleExchangeRateMonth: '2026-09' }
  const patch = await buildAssignmentDetailsPatch({ salePrice: '20', saleCurrency: 'USD', remark: '补充资料' }, previous, new Date(), { query: async () => { throw new Error('must not query') } } as never)
  assert.deepEqual(patch.payload, { remark: '补充资料' })
})

test('download authorization recognizes production attachments in local and Feishu snapshots only', () => {
  const keys = productionImageKeys({
    productImages: [{ asset_id: 'local-product' }],
    cadImages: [{ asset_id: 'local-cad' }],
    finalConfirmationImages: [{ asset_id: 'local-final' }],
    customerLogos: [{ asset_id: 'local-logo' }],
    dxfFiles: [{ asset_id: 'local-dxf' }],
    fields: {
      产品图片: [{ file_token: 'remote-product' }],
      CAD图: [{ file_token: 'remote-cad' }],
      客户logo: [{ file_token: 'remote-logo' }],
      镭射DXF文件: [{ file_token: 'remote-dxf' }],
      unrelated: [{ file_token: 'private-file' }],
    },
  })
  assert.deepEqual([...keys].sort(), ['local-cad', 'local-dxf', 'local-final', 'local-logo', 'local-product', 'remote-cad', 'remote-dxf', 'remote-logo', 'remote-product'])
})

test('only sales owner at assignment can upload customer logo and DXF', () => {
  const input = { salesPolicy: true, followerPolicy: false, isSuperAdmin: false, isSalesOwner: true, isAssignedFollower: false, workflowStatus: '待指派跟单员' }
  assert.doesNotThrow(() => assertProductionAttachmentsEditable(input, ['customerLogos', 'dxfFiles']))
  for (const override of [{ workflowStatus: '待提交CAD' }, { isSalesOwner: false }, { salesPolicy: false }]) {
    assert.throws(() => assertProductionAttachmentsEditable({ ...input, ...override }, ['customerLogos']), { message: 'production_order_attachment_locked' })
  }
})

test('assignment quote details are optional, bounded and synchronized without changing price snapshots', async () => {
  const input = assignmentDetailsSchema.parse({ quoteDetails: ' 核对后的报价明细 ' })
  const patch = await buildAssignmentDetailsPatch(input, {}, new Date(), { query: async () => { throw new Error('must not query') } } as never)
  assert.deepEqual(patch, { payload: { quoteDetails: '核对后的报价明细' }, fields: { 报价格明细: '核对后的报价明细' } })
  assert.equal(assignmentDetailsSchema.safeParse({ quoteDetails: 'a'.repeat(8001) }).success, false)
})

test('product pictures use assignment owner permissions and remain locked after submission', () => {
  const input = { salesPolicy: true, followerPolicy: false, isSuperAdmin: false, isSalesOwner: true, isAssignedFollower: false, workflowStatus: '待指派跟单员' }
  assert.doesNotThrow(() => assertProductionAttachmentsEditable(input, ['productImages']))
  for (const override of [{ workflowStatus: '待提交CAD' }, { isSalesOwner: false }, { salesPolicy: false }]) {
    assert.throws(() => assertProductionAttachmentsEditable({ ...input, ...override }, ['productImages']), { message: 'production_order_attachment_locked' })
  }
})

test('table product details validate options and sync weights without touching price snapshots', async () => {
  const input = assignmentDetailsSchema.parse({ style: '耳夹', material: 'S925', gramWeight: '0', castingWeight: '' })
  const patch = await buildAssignmentDetailsPatch(input, { salePrice: 20 }, new Date(), { query: async () => { throw new Error('must not query rates') } } as never)
  assert.deepEqual(patch, { payload: { style: '耳夹', material: 'S925', gramWeight: 0, castingWeight: null }, fields: { 款式: '耳夹', 材质: 'S925', 克重: 0, 倒模重量: null } })
  for (const field of ['gramWeight', 'castingWeight']) for (const value of ['-1', 'Infinity', 'invalid']) assert.equal(assignmentDetailsSchema.safeParse({ [field]: value }).success, false)
  for (const field of ['style', 'material']) assert.equal(assignmentDetailsSchema.safeParse({ [field]: 'unknown' }).success, false)
})
