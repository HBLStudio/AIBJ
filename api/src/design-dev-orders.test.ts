import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { allowedExcelProductionOrderOrigins, assertDesignDevSuppliersInRoster, canCreateDesignDevOrders, designDevOrderFingerprint, parseDesignDevOrdersInput } from './design-dev-orders.js'

test('only design development and super admins can create local labor entries', () => {
  assert.equal(canCreateDesignDevOrders(['design_dev']), true)
  assert.equal(canCreateDesignDevOrders(['super_admin']), true)
  assert.equal(canCreateDesignDevOrders(new Set(['design_dev', 'quoter'])), true)
  assert.equal(canCreateDesignDevOrders(['quoter']), false)
  assert.equal(canCreateDesignDevOrders(['sales']), false)
  assert.equal(canCreateDesignDevOrders(['boss']), false)
  assert.equal(canCreateDesignDevOrders([]), false)
  assert.deepEqual(allowedExcelProductionOrderOrigins(['quoter']), [])
  assert.deepEqual(allowedExcelProductionOrderOrigins(['design_dev']), ['design_dev'])
  assert.deepEqual(allowedExcelProductionOrderOrigins(['super_admin']), ['design_dev'])
})

test('parses design-dev Excel metadata and rejects invalid payloads', () => {
  const parsed = parseDesignDevOrdersInput(JSON.stringify([{
    sku: ' SKU-1 ',
    orderType: '样品',
    style: '戒指',
    productionRequirements: '抛光',
    customerName: '客户甲',
    businessNote: '给设计师的说明',
    supplier: '供应商甲',
    orderQuantity: '12',
    unitPrice: '3.5',
    remark: '加急',
    gramWeight: '1.68',
    imageFields: ['order-0-image-0'],
  }]))
  assert.deepEqual(parsed, [{
    origin: 'design_dev',
    sku: 'SKU-1',
    orderType: '样品',
    style: '戒指',
    productionRequirements: '抛光',
    customerName: '客户甲',
    businessNote: '给设计师的说明',
    supplier: '供应商甲',
    orderQuantity: '12',
    unitPrice: '3.5',
    remark: '加急',
    gramWeight: '1.68',
    castingWeight: '',
    imageFields: ['order-0-image-0'],
    packagingImageFields: [],
    cadImageFields: [],
  }])
  assert.equal(parseDesignDevOrdersInput('[]'), null)
  assert.equal(parseDesignDevOrdersInput(JSON.stringify([{ sku: 'SKU-1', imageFields: [] }])), null)
  assert.ok(parseDesignDevOrdersInput(JSON.stringify([{ sku: 'SKU-1', orderType: '大货', packagingImageFields: ['order-0-packaging-0'] }])))
  assert.equal(parseDesignDevOrdersInput('{'), null)
  assert.equal(parseDesignDevOrdersInput(JSON.stringify([{ sku: '', imageFields: ['a'] }])), null)
})

test('design development rejects missing, blank, unknown and multiple order types', () => {
  for (const orderType of [undefined, '', ' ', '小样', '样品,大货', ['样品'], null, 0]) {
    assert.equal(parseDesignDevOrdersInput(JSON.stringify([{ sku: 'SKU-1', orderType, imageFields: ['a'] }])), null)
  }
  for (const orderType of ['样品', '大货']) {
    assert.equal(parseDesignDevOrdersInput(JSON.stringify([{ sku: 'SKU-1', orderType, imageFields: ['a'] }]))?.[0].orderType, orderType)
  }
})

test('design-dev order route checks the labor action policy', () => {
  const source = fs.readFileSync(new URL('./design-dev-orders.ts', import.meta.url), 'utf8')
  assert.match(source, /labor\.design_dev_order\.create/)
})

test('rejects an Excel order whose supplier is absent from the local roster', async () => {
  const pool = {
    query: async () => ({ rows: [{ payload: { fields: { 供应商名称: '供应商甲' } } }] }),
  }
  await assert.rejects(
    () => assertDesignDevSuppliersInRoster(pool, [{ origin: 'design_dev', supplier: '供应商乙' }]),
    (error: unknown) => error instanceof Error
      && error.message === 'design_dev_supplier_not_in_roster'
      && (error as { supplierName?: string }).supplierName === '供应商乙',
  )
})

test('accepts a supplier present in the local roster', async () => {
  const pool = {
    query: async () => ({ rows: [{ payload: { fields: { 供应商名称: '供应商甲' } } }] }),
  }
  await assertDesignDevSuppliersInRoster(pool, [{ origin: 'quoter', supplier: '供应商甲' }])
})

test('parses quoter excel metadata without requiring product images', () => {
  const parsed = parseDesignDevOrdersInput(JSON.stringify([{
    origin: 'quoter',
    sku: 'GSE2690-P-7X11',
    style: '',
    productionRequirements: '耳钉\n材质：925纯银',
    customerName: '',
    businessNote: '',
    supplier: '骏娅不锈钢饰品',
    orderQuantity: '40',
    unitPrice: '6.5',
    remark: '',
    castingWeight: '9.2',
    cadImageFields: ['order-0-cad-0'],
  }]))
  assert.deepEqual(parsed, [{
    origin: 'quoter',
    sku: 'GSE2690-P-7X11',
    style: '',
    productionRequirements: '耳钉\n材质：925纯银',
    customerName: '',
    businessNote: '',
    supplier: '骏娅不锈钢饰品',
    orderQuantity: '40',
    unitPrice: '6.5',
    remark: '',
    gramWeight: '',
    castingWeight: '9.2',
    imageFields: [],
    packagingImageFields: [],
    cadImageFields: ['order-0-cad-0'],
  }])
  assert.ok(parseDesignDevOrdersInput(JSON.stringify([{ origin: 'quoter', sku: 'SKU-1', imageFields: [] }])))
})

test('design-dev order fingerprint changes when images, cad or unit price change', () => {
  const order = {
    origin: 'design_dev' as const,
    orderType: '样品',
    sku: 'SKU-1',
    productionRequirements: '',
    customerName: '',
    businessNote: '',
    supplier: '甲',
    orderQuantity: '1',
    unitPrice: '2',
    remark: '',
    gramWeight: '1.2',
    castingWeight: '',
    images: [{ filename: 'a.png', mimetype: 'image/png', buffer: Buffer.from('a') }],
    packagingImages: [] as Array<{ filename: string; mimetype: string; buffer: Buffer }>,
    cadImages: [] as Array<{ filename: string; mimetype: string; buffer: Buffer }>,
  }
  const first = designDevOrderFingerprint([order])
  const same = designDevOrderFingerprint([{ ...order, images: [{ filename: 'a.png', mimetype: 'image/png', buffer: Buffer.from('a') }] }])
  const price = designDevOrderFingerprint([{ ...order, unitPrice: '3' }])
  const image = designDevOrderFingerprint([{ ...order, images: [{ filename: 'a.png', mimetype: 'image/png', buffer: Buffer.from('b') }] }])
  const packaging = designDevOrderFingerprint([{ ...order, packagingImages: [{ filename: 'pack.png', mimetype: 'image/png', buffer: Buffer.from('p') }] }])
  const cad = designDevOrderFingerprint([{ ...order, cadImages: [{ filename: 'cad.png', mimetype: 'image/png', buffer: Buffer.from('c') }] }])
  const origin = designDevOrderFingerprint([{ ...order, origin: 'quoter' }])
  const casting = designDevOrderFingerprint([{ ...order, castingWeight: '9.2' }])
  const supplier = designDevOrderFingerprint([{ ...order, supplier: '乙' }])
  const supplierRemark = designDevOrderFingerprint([{ ...order, remark: '供应商备注变更' }])
  const customer = designDevOrderFingerprint([{ ...order, customerName: '客户甲' }])
  const businessNote = designDevOrderFingerprint([{ ...order, businessNote: '改过的业务备注' }])
  const imageName = designDevOrderFingerprint([{ ...order, images: [{ filename: 'b.png', mimetype: 'image/png', buffer: Buffer.from('a') }] }])
  const imageType = designDevOrderFingerprint([{ ...order, images: [{ filename: 'a.png', mimetype: 'image/webp', buffer: Buffer.from('a') }] }])
  assert.equal(first, same)
  assert.notEqual(first, price)
  assert.notEqual(first, image)
  assert.notEqual(first, packaging)
  assert.notEqual(first, cad)
  assert.notEqual(first, origin)
  assert.notEqual(first, casting)
  assert.notEqual(first, supplier)
  assert.notEqual(first, supplierRemark)
  assert.notEqual(first, customer)
  assert.notEqual(first, businessNote)
  assert.notEqual(first, imageName)
  assert.notEqual(first, imageType)
  assert.notEqual(first, designDevOrderFingerprint([{ ...order, orderType: '大货' }]))
})
