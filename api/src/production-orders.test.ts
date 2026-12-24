import test from 'node:test'
import assert from 'node:assert/strict'
import { buildProductionOrderQuoteDetails, parseProductionOrderBatchInput, parseProductionOrderInput, productionOrderFingerprint, readProductionOrderIdempotencyKey, resolveProductionOrderTextFields, selectProductionOrderQuoteImages, uniqueProductionOrderRecordIds } from './production-orders.js'
import { quoteOrderFieldsSchema } from './production-order-quote-fields.js'

const sampleOrder = { orderType: ['样品'], needsCadConfirmation: true, needsProductImages: true }

test('quote production order may omit a follower and keeps optional quantity fields', () => {
  const withoutFollower = parseProductionOrderInput({ ...sampleOrder })
  assert.equal(withoutFollower.success, true)
  if (withoutFollower.success) assert.equal(withoutFollower.data.handlerId, '')
  const parsed = parseProductionOrderInput({ ...sampleOrder, handlerId: 'on_follower' })
  assert.equal(parsed.success, true)
  if (!parsed.success) return
  assert.deepEqual(parsed.data.orderType, ['样品'])
  assert.equal(parsed.data.needsMold, false)
  assert.equal(parsed.data.needsProductImages, true)
  assert.equal(parsed.data.handlerId, 'on_follower')
  assert.equal(parsed.data.orderQuantity, '')
  assert.equal(parsed.data.expectedQuantity, '')
  assert.equal(parsed.data.salePrice, '')
  assert.equal(parsed.data.saleCurrency, 'USD')
  assert.equal(parsed.data.customerVersionFee, '')
})

test('quote production order accepts supported sale currencies and rejects unknown ones', () => {
  const parsed = parseProductionOrderInput({ ...sampleOrder, salePrice: '12.5', saleCurrency: 'EUR' })
  assert.equal(parsed.success, true)
  if (parsed.success) assert.equal(parsed.data.saleCurrency, 'EUR')
  assert.equal(parseProductionOrderInput({ ...sampleOrder, saleCurrency: 'HKD' }).success, false)
})

test('production order rejects unsupported enum values and oversized attachments', () => {
  assert.equal(parseProductionOrderInput({ ...sampleOrder, urgency: '立即发货' }).success, false)
  assert.equal(parseProductionOrderInput({ ...sampleOrder, orderType: ['样品', '其它'] }).success, false)
  assert.equal(parseProductionOrderInput({ ...sampleOrder, handlerId: 'on_follower', orderType: ['样品', '大货'] }).success, false)
  const moldRequired = parseProductionOrderInput({ ...sampleOrder, orderType: ['大货'], needsCadConfirmation: true, needsMold: true })
  assert.equal(moldRequired.success, true)
  if (moldRequired.success) assert.equal(moldRequired.data.needsMold, true)
  const sample = parseProductionOrderInput({ ...sampleOrder, orderType: ['样品'], needsCadConfirmation: true, needsMold: true })
  assert.equal(sample.success, true)
  if (sample.success) assert.equal(sample.data.needsMold, false)
  for (const orderType of ['样品', '大货']) {
    const cadRequired = parseProductionOrderInput({ ...sampleOrder, orderType: [orderType], needsCadConfirmation: undefined })
    assert.equal(cadRequired.success, false)
    if (!cadRequired.success) assert.ok(cadRequired.error.issues.some((issue) => issue.message === 'production_order_needs_cad_confirmation_required'))
    const imagesRequired = parseProductionOrderInput({ ...sampleOrder, orderType: [orderType], needsMold: false, needsProductImages: undefined })
    assert.equal(imagesRequired.success, false)
    if (!imagesRequired.success) assert.ok(imagesRequired.error.issues.some((issue) => issue.message === 'production_order_needs_product_images_required'))
  }
  assert.equal(parseProductionOrderInput({ ...sampleOrder, needsMold: '是' }).success, false)
  const single = parseProductionOrderInput({ ...sampleOrder, handlerId: 'on_follower', orderType: ['大货'], needsCadConfirmation: true })
  assert.equal(single.success, false)
  if (!single.success) assert.equal(single.error.issues[0]?.message, 'production_order_needs_mold_required')
  const bulkWithoutMold = parseProductionOrderInput({ ...sampleOrder, handlerId: 'on_follower', orderType: ['大货'], needsCadConfirmation: true, needsMold: false })
  assert.equal(bulkWithoutMold.success, true)
  if (bulkWithoutMold.success) assert.deepEqual(bulkWithoutMold.data.orderType, ['大货'])
  assert.equal(parseProductionOrderInput({ ...sampleOrder, productImages: Array.from({ length: 11 }, () => ({})) }).success, false)
})

test('production order quote images can be removed by identity and invalid identities are rejected', () => {
  const images = [
    { asset_id: 'asset-1', name: 'one.png' },
    { file_token: 'token-2', name: 'two.png' },
  ]
  assert.deepEqual(selectProductionOrderQuoteImages(images), { images, error: null })
  assert.deepEqual(selectProductionOrderQuoteImages(images, ['asset:asset-1']), { images: [images[0]], error: null })
  assert.deepEqual(selectProductionOrderQuoteImages(images, []), { images: [], error: null })
  assert.equal(selectProductionOrderQuoteImages(images, ['asset:asset-1', 'asset:asset-1']).error, 'production_order_product_images_invalid')
  assert.equal(selectProductionOrderQuoteImages(images, ['asset:other']).error, 'production_order_product_images_invalid')
})

test('production CAD defaults ignore malformed entries and remain optional', () => {
  assert.deepEqual(buildProductionOrderQuoteDetails({ payload: {} }).cadImages, [])
  assert.deepEqual(buildProductionOrderQuoteDetails({ payload: { fields: { CAD图: [null, 'bad', {}, { asset_id: 'cad-asset' }, { file_token: 'cad-token' }] } } }).cadImages, [{ asset_id: 'cad-asset' }, { file_token: 'cad-token' }])
  assert.equal(parseProductionOrderInput({ ...sampleOrder, cadImageKeepIds: Array(11).fill('asset:cad') }).success, false)
})

test('batch production order preview and creation accept quote IDs only', () => {
  const preview = parseProductionOrderBatchInput({ recordIds: ['quote-1', 'quote-1', 'quote-2'] })
  assert.equal(preview.success, true)
  if (!preview.success) return
  assert.deepEqual(preview.data, { recordIds: ['quote-1', 'quote-1', 'quote-2'] })
  assert.deepEqual(uniqueProductionOrderRecordIds(preview.data.recordIds), ['quote-1', 'quote-2'])
  const create = parseProductionOrderBatchInput({ recordIds: ['quote-1'], order: { ...sampleOrder, handlerId: 'on_follower' } })
  assert.equal(create.success, true)
  if (!create.success) return
  assert.deepEqual(create.data, { recordIds: ['quote-1'] })
  const withoutFollower = parseProductionOrderBatchInput({ recordIds: ['quote-1'], order: { ...sampleOrder,} })
  assert.equal(withoutFollower.success, true)
  if (withoutFollower.success) assert.deepEqual(withoutFollower.data, { recordIds: ['quote-1'] })
})

test('production order idempotency keys are bounded and fingerprints include attachments', () => {
  assert.equal(readProductionOrderIdempotencyKey(' order-1 '), 'order-1')
  assert.equal(readProductionOrderIdempotencyKey(undefined), null)
  assert.throws(() => readProductionOrderIdempotencyKey('bad key'), /production_order_idempotency_key_invalid/)
  const input = parseProductionOrderInput({ ...sampleOrder, sku: 'SKU-1', handlerId: 'on_follower' })
  assert.equal(input.success, true)
  if (!input.success) return
  const first = productionOrderFingerprint(input.data, [{ slot: 'dxfFiles', filename: 'part.dxf', mimetype: 'application/dxf', buffer: Buffer.from('a') }])
  const same = productionOrderFingerprint(input.data, [{ slot: 'dxfFiles', filename: 'part.dxf', mimetype: 'application/dxf', buffer: Buffer.from('a') }])
  const changed = productionOrderFingerprint(input.data, [{ slot: 'dxfFiles', filename: 'part.dxf', mimetype: 'application/dxf', buffer: Buffer.from('b') }])
  assert.equal(first, same)
  assert.notEqual(first, changed)
})

test('production order defaults copy jewelry quote SKU into 业务提供', () => {
  const result = buildProductionOrderQuoteDetails({
    payload: { fields: { SKU: 'QUOTE-SKU', 产品描述: '生产要求正文', 材质: 'S925' } },
  })
  assert.equal(result.sku, 'QUOTE-SKU')
  assert.equal(result.productionRequirements, '生产要求正文')
  assert.doesNotMatch(result.quoteDetails, /QUOTE-SKU/)
  const fromFeishuText = buildProductionOrderQuoteDetails({
    payload: { fields: { SKU: [{ text: 'GHE629-P-3X6' }] } },
  })
  assert.equal(fromFeishuText.sku, 'GHE629-P-3X6')
  assert.equal(buildProductionOrderQuoteDetails({ payload: { fields: { 产品描述: '无SKU' } } }).sku, '')
  assert.equal(buildProductionOrderQuoteDetails({ payload: { fields: { SKU: 'A'.repeat(201) } } }).sku, 'A'.repeat(200))
})

test('production order defaults unpack Feishu 产品描述 into 生产要求(业务填写)', () => {
  const result = buildProductionOrderQuoteDetails({
    payload: { fields: { 产品描述: [{ text: '18K白 高品质' }] } },
  })
  assert.equal(result.productionRequirements, '18K白 高品质')
})

test('batch production order fills empty 生产要求 and SKU from each quote default', () => {
  const parsed = parseProductionOrderBatchInput({ recordIds: ['quote-1'], order: { ...sampleOrder, handlerId: 'on_follower' } })
  assert.equal(parsed.success, true)
  if (!parsed.success) return
  const order = quoteOrderFieldsSchema.parse({})
  assert.deepEqual(order.orderType, [])
  assert.equal(order.needsCadConfirmation, undefined)
  assert.equal(order.needsMold, undefined)
  const defaults = buildProductionOrderQuoteDetails({
    payload: { fields: { SKU: 'QUOTE-SKU', 产品描述: '吊坠需加保护膜', 材质: 'S925' } },
  })
  const resolved = resolveProductionOrderTextFields(order, defaults)
  assert.equal(order.productionRequirements, '')
  assert.equal(order.sku, '')
  assert.equal(resolved.productionRequirements, '吊坠需加保护膜')
  assert.equal(resolved.sku, 'QUOTE-SKU')
  assert.equal(resolved.quoteDetails, defaults.quoteDetails)
})

test('explicit production requirements and SKU are not replaced by quote defaults', () => {
  const resolved = resolveProductionOrderTextFields(
    { productionRequirements: '业务手填要求', quoteDetails: '', sku: 'FORM-SKU' },
    { productionRequirements: '报价产品描述', quoteDetails: '银价：16', sku: 'QUOTE-SKU' },
  )
  assert.equal(resolved.productionRequirements, '业务手填要求')
  assert.equal(resolved.sku, 'FORM-SKU')
  assert.equal(resolved.quoteDetails, '银价：16')
})

test('production order quote details follow the legacy material-specific format', () => {
  const quote = { payload: { fields: { 材质: 'S925', 银价: '16', 倒模重量: '0.3', 半成品重量: '0.5', 报价员备注: '实物为准', 报价员: [{ name: '黎有妹' }] } } }
  const details = buildProductionOrderQuoteDetails(quote, { calculationInputs: null, calculationResult: '17.94', approvedAt: '2026-09-03T02:00:00.000Z', quoterName: '黎有妹' }).quoteDetails
  assert.equal(details, '银价：16\n预估银重：0.8g\n采购成本：17.94\n版费：-\n报价人：黎有妹\n报价日期：2026/09/03\n报价员备注：实物为准')
  const gold = buildProductionOrderQuoteDetails({ payload: { fields: { 材质: '18K', 足金金价: '500', 倒模重量: '1' } } }, { calculationInputs: null, calculationResult: null, approvedAt: null, quoterName: null }).quoteDetails
  assert.match(gold, /金价：500\n预估金重：1g/)
  const copper = buildProductionOrderQuoteDetails({ payload: { fields: { 材质: '铜' } } }).quoteDetails
  assert.doesNotMatch(copper, /银价|金价|预估银重|预估金重/)
})

test('production order quote details use the current active 报价员备注 comment', () => {
  const details = buildProductionOrderQuoteDetails(
    { payload: { fields: { 材质: 'S925', 银价: '16' } } },
    { calculationInputs: null, calculationResult: null, approvedAt: null, quoterName: null, quoterNote: '版费按实际画图费收取' },
  ).quoteDetails
  assert.match(details, /报价员备注：版费按实际画图费收取/)
})

test('production order quote details exclude stale silver plain-chain casting weight', () => {
  const details = buildProductionOrderQuoteDetails({ payload: { fields: { 材质: 'S925', 款式: '素链-项链', 银价: '13', 半成品重量: '26', 倒模重量: '26' } } }).quoteDetails
  assert.match(details, /预估银重：26g/)
  assert.doesNotMatch(details, /预估银重：52g/)
  const zero = buildProductionOrderQuoteDetails({ payload: { fields: { 材质: 'S925', 款式: '素链-手链', 半成品重量: '0', 倒模重量: '26' } } }).quoteDetails
  assert.match(zero, /预估银重：0g/)
  const catalog = buildProductionOrderQuoteDetails({ payload: { fields: {
    材质: '14K', 款式: '素链-项链', 倒模重量: '0.62', 半成品重量: '0.67', 跳过确认工费: true,
    上架款K金素链: { businessId: 'KGSL-0087', sku: 'GC02-G-1.0-18' },
  } } }).quoteDetails
  assert.match(catalog, /预估金重：0.62g/)
})

test('production order quote details use plate-fee amount instead of reference id', () => {
  const details = buildProductionOrderQuoteDetails(
    { payload: { fields: { 材质: 'S925', 银价: '15.5', 版费: 'BF-0008', 识别结果: JSON.stringify({ 版费: 'BF-0008' }) } } },
    {
      calculationInputs: {
        inputs: {
          fields: { 版费: 'BF-0008' },
          rows: [{ groupKey: '版费', unitPrice: '250', quantity: '1', subtotal: '250' }],
        },
        result: 131.46,
        breakdown: { 版费: 250 },
      },
      calculationResult: '131.46',
      approvedAt: '2026-09-14T02:00:00.000Z',
      quoterName: '黄晴晴',
    },
  ).quoteDetails
  assert.match(details, /版费：250元不含样/)
  assert.doesNotMatch(details, /BF-0008/)
  const idOnly = buildProductionOrderQuoteDetails(
    { payload: { fields: { 材质: 'S925', 版费: 'BF-0007' } } },
  ).quoteDetails
  assert.match(idOnly, /版费：-/)
  assert.doesNotMatch(idOnly, /BF-0007/)
})
