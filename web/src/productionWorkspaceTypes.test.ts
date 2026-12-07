import assert from 'node:assert/strict'
import test from 'node:test'
import { canSeeProductionConfirmedLaborFee } from '../../shared/production-list-fields'
import {
  defaultProductionVisibleFields,
  productionFieldById,
  productionFieldValue,
  normalizeProductionColumnFilters,
  productionAvailableFields,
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
  businessSku: 'MOE57-14K',
  followerSku: 'FOLLOW-MOE57',
  image: '/img.png',
  productionRequirements: '耳钉',
  businessRequirements: '业务要求',
  followerRequirements: '跟单补充说明',
  createMethod: 'quote_system',
  createMethodLabel: '系统创建',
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
  salePrice: { amount: 111, currency: 'USD', rmb: 732.6, exchangeRate: 6.6 },
}

test('production list removes CAD result while preserving CAD attachments and workflow inputs', () => {
  assert.equal(productionFieldById.has('cadResult'), false)
  assert.equal(defaultProductionVisibleFields.includes('cadResult'), false)
  assert.equal(productionFieldById.get('sampleResult')?.label, '产品确认结果')
  assert.equal(productionFieldById.get('cadImages')?.label, 'CAD图')
  assert.equal(productionFieldById.get('needsCadConfirmation')?.label, '需确认CAD图')
  assert.deepEqual(normalizeProductionColumnFilters([{ field: 'cadResult', values: ['可生产'] }, { field: 'sampleResult', values: ['重新做'] }]), [{ field: 'sampleResult', values: ['重新做'] }])
})

test('retired production supplier note cannot reappear through saved filters or visible fields', () => {
  assert.equal(productionFieldById.has('supplierNote'), false)
  assert.equal(defaultProductionVisibleFields.includes('supplierNote'), false)
  assert.deepEqual(normalizeProductionColumnFilters([{ field: 'supplierNote', values: ['旧说明'] }, { field: 'remark', values: ['业务说明'] }]), [{ field: 'remark', values: ['业务说明'] }])
})

test('production field config starts with 状态 and includes 产品图 through 记录编号', () => {
  assert.equal(productionFields[0]?.label, '状态')
  for (const [id, label] of Object.entries({ sampleResult: '产品确认结果', supplierUnitPrice: '供应商参考价', pushedAt: '业务指派跟单时间', updatedAt: '更新时间', recordId: '单据编号' })) {
    assert.equal(productionFieldById.get(id)?.label, label)
  }
  assert.equal(productionFieldById.get('createdAt')?.label, '创建时间')
  assert.deepEqual(defaultProductionVisibleFields, productionFields.map((field) => field.id))
  assert.equal(productionFieldById.has('orderStatus'), false)
  assert.equal(productionFieldById.get('mabangOrder')?.label, '马帮单号')
  assert.equal(defaultProductionVisibleFields.includes('mabangOrder'), true)
  assert.equal(productionFieldValue('mabangOrder', record), 'MB-20261021-001')
  assert.equal(productionFieldValue('sku', record), 'MOE57-14K')
  assert.equal(productionFieldById.get('sku')?.label, '当前SKU')
  assert.equal(productionFieldById.get('businessSku')?.label, '业务SKU')
  assert.equal(productionFieldById.get('followerSku')?.label, '跟单SKU')
  assert.equal(productionFieldById.get('productionRequirements')?.label, '业务生产要求')
  assert.equal(productionFieldById.get('followerRequirements')?.label, '跟单生产要求')
  assert.equal(productionFieldById.get('orderType')?.label, '订单类型')
  assert.equal(productionFieldValue('businessSku', record), 'MOE57-14K')
  assert.equal(productionFieldValue('followerSku', record), 'FOLLOW-MOE57')
  assert.equal(productionFieldValue('productionRequirements', record), '耳钉')
  assert.equal(productionFieldValue('followerRequirements', record), '跟单补充说明')
  assert.equal(productionFieldValue('handler', record), '跟单甲')
  assert.equal(productionFieldById.get('salePrice')?.label, '客户售价（原币）')
  assert.equal(productionFieldById.get('saleCurrency')?.label, '售价币种')
  assert.equal(productionFieldById.get('salePrice')?.type, 'number')
  assert.equal(productionFieldById.get('saleCurrency')?.type, 'status')
  assert.equal(productionFieldById.get('saleExchangeRate')?.type, 'number')
  assert.equal(productionFieldById.get('salePriceRmb')?.type, 'number')
  assert.equal(productionFieldById.get('saleExchangeRate')?.label, '汇率')
  assert.equal(productionFieldById.get('salePriceRmb')?.label, '客户售价（人民币）')
  assert.equal(productionFieldValue('salePrice', record), '111')
  assert.equal(productionFieldValue('saleCurrency', record), 'USD')
  assert.equal(productionFieldValue('saleExchangeRate', record), '6.6')
  assert.equal(productionFieldValue('salePriceRmb', record), '732.6')
  assert.equal(productionFieldValue('createMethod', record), '系统创建')
  assert.equal(productionFieldValue('recordId', record), 'rec-1')
})

test('currency stays visible without a sale amount and older list responses remain compatible', () => {
  const currencyOnly = { ...record, salePrice: null, saleCurrency: 'EUR' }
  assert.equal(productionFieldValue('saleCurrency', currencyOnly), 'EUR')
  assert.equal(productionFieldValue('salePrice', currencyOnly), '')
  assert.equal(productionFieldValue('saleExchangeRate', currencyOnly), '')
  assert.equal(productionFieldValue('saleCurrency', record), 'USD')
  assert.equal(productionFieldValue('saleCurrency', { ...record, salePrice: null }), '')
})

test('sample and mold images are available after the workflow advances', () => {
  for (const [field, label] of [['sampleImages', '产品影像'], ['moldImages', '版种影像']]) {
    assert.equal(productionFieldById.get(field!)?.label, label)
    assert.equal(defaultProductionVisibleFields.includes(field!), true)
    assert.equal(productionAvailableFields(false).some(({ id }) => id === field), true)
  }
})

test('retired creation labor fee is absent from production columns for every role', () => {
  for (const roles of [[], ['sales'], ['design_dev'], ['order_follower'], ['production_reader'], ['sales', 'quoter']]) assert.equal(canSeeProductionConfirmedLaborFee(roles), false)
  for (const roles of [['quoter'], ['super_admin'], ['super_admin', 'sales']]) assert.equal(canSeeProductionConfirmedLaborFee(roles), true)
  assert.equal(productionAvailableFields(true, false).some(({ id }) => id === 'confirmedLaborFee'), false)
  assert.equal(productionAvailableFields(true, true).some(({ id }) => id === 'confirmedLaborFee'), false)
  assert.equal(productionAvailableFields(false, true).some(({ id }) => id === 'confirmedLaborFee'), false)
  assert.equal(productionFieldById.has('confirmedLaborFee'), false)
  assert.equal(defaultProductionVisibleFields.includes('confirmedLaborFee'), false)
  assert.deepEqual(normalizeProductionColumnFilters([
    { field: 'confirmedLaborFee', values: ['6.5'] }, { field: 'laborFlow', values: ['是'] },
  ]), [{ field: 'laborFlow', values: ['是'] }])
})

test('followers hide sample result and shipment fields; payload text reads supplier', () => {
  assert.equal(productionFollowerHidesRestrictedFields(false, true), true)
  assert.equal(productionFollowerHidesRestrictedFields(true, true), false)
  assert.equal(productionFollowerHidesRestrictedFields(true, false), false)
  assert.equal(productionPayloadText({ supplier: '军盛纯银' }, 'supplier'), '军盛纯银')
  assert.equal(productionPayloadText(null, 'supplier'), '')
})

test('production people and supplier fields preserve values and empty placeholders', () => {
  const populated = { ...record, quoter: { unionId: 'on_q', name: '报价甲' }, purchaser: { unionId: 'on_p', name: '采购甲' }, supplier: '供应商甲' }
  for (const [field, label] of [['quoter', '报价员'], ['purchaser', '采购员'], ['supplier', '供应商']]) {
    assert.equal(productionFieldById.get(field!)?.label, label)
    assert.equal(defaultProductionVisibleFields.includes(field!), true)
    assert.equal(productionFieldValue(field!, record), '')
  }
  assert.equal(productionFieldValue('quoter', populated), '报价甲')
  assert.equal(productionFieldValue('purchaser', populated), '采购甲')
  assert.equal(productionFieldValue('supplier', populated), '供应商甲')
  assert.equal(productionAvailableFields(false).some((field) => field.id === 'supplier'), false)
  assert.equal(productionAvailableFields(true).some((field) => field.id === 'supplier'), true)
  assert.equal(productionAvailableFields(false).some((field) => field.id === 'purchaser'), true)
})

test('normalizes legacy production creation labels to 关联生成', () => {
  assert.deepEqual(normalizeProductionColumnFilters([
    { field: 'createMethod', values: ['报价系统', '样品转大货', '系统创建'] },
    { field: 'orderType', values: ['样品'] },
  ]), [
    { field: 'createMethod', values: ['关联生成'] },
    { field: 'orderType', values: ['样品'] },
  ])
  assert.deepEqual(normalizeProductionColumnFilters([
    { field: 'createMethod', values: ['人工创建'] },
  ]), [
    { field: 'createMethod', values: ['手动新建'] },
  ])
})

test('production status column filters migrate legacy terminal labels to distinct outcomes', () => {
  const statusField = productionFieldById.get('status')
  assert.deepEqual(statusField?.options?.slice(-6), ['入库发货', '已转大货', '流程完成', '已结单', '退货', '作废'])
  assert.equal(statusField?.options?.includes('已完成'), false)
  assert.equal(statusField?.options?.includes('已作废'), false)
  assert.deepEqual(normalizeProductionColumnFilters([
    { field: 'status', values: ['已完成', '退货', '已作废', '作废', '退货'] },
  ]), [{ field: 'status', values: ['入库发货', '已转大货', '流程完成', '退货', '作废'] }])
  assert.deepEqual(normalizeProductionColumnFilters([{ field: 'status', values: ['入库发货'] }]), [{ field: 'status', values: ['入库发货'] }])
  assert.deepEqual(normalizeProductionColumnFilters([
    { field: 'status', values: ['已作废'] },
  ]), [{ field: 'status', values: ['退货', '作废'] }])
})

test('production logo and labor review fields use the confirmed labels and two review choices', () => {
  const fields = productionAvailableFields(true)
  assert.equal(fields.find((field) => field.id === 'customerLogos')?.label, 'LOGO图')
  assert.equal(fields.find((field) => field.id === 'remark')?.label, '业务备注')
  assert.equal(fields.find((field) => field.id === 'laborFlow')?.label, '需工费审核')
  assert.deepEqual(fields.find((field) => field.id === 'laborFlow')?.options, ['是', '否'])
  assert.deepEqual(normalizeProductionColumnFilters([
    { field: 'laborFlow', values: ['需要工费审核', '是', '直接合同下单', '否'] },
  ]), [{ field: 'laborFlow', values: ['是', '否'] }])
})
