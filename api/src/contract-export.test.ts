import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import ExcelJS from 'exceljs'
import {
  contractExportUsesProductPackagingImages,
  contractExportMode,
  parseContractIssueBody,
  parseContractExportBody,
  sameContractExportSnapshot,
  toContractExportRecord,
  toPurchaseExportRecord,
  MAX_CONTRACT_EXPORT_RECORDS,
  missingContractSuppliers,
} from './contract-export.js'
import { expectedIssueImageApprovals, staleIssueImageApprovals } from './contract-issue-images.js'
import type { LaborQueryRow } from './labor-workspace-access.js'
import { createPurchaseWorkbook } from './purchase-export-workbook.js'

// These tests cover image selection, labels and order. Download provenance and
// local storage identity are verified separately by the image loader tests.
function selectedImages(images: ReturnType<typeof toContractExportRecord>['cadImages']) {
  return images.map(({ fileToken, name, extra, kind }) => ({
    fileToken, name, ...(extra !== undefined ? { extra } : {}), kind,
  }))
}

test('both contract mappings retain confirmed three-place prices and explicit zero before historical fees', () => {
  const row = {
    id: 'contract-precision', fields: { 材质: 'S925', 数量: '100', 工费: '99.999', 给供应商的版费: '1.23' },
    final_price: '12.345', final_plate_fee: '1.23',
  } as unknown as LaborQueryRow
  for (const map of [toContractExportRecord, toPurchaseExportRecord]) {
    assert.equal(map(row).laborFee, 12.345)
    assert.equal(map({ ...row, final_price: '0' }).laborFee, 0)
    assert.equal(map({ ...row, final_price: null }).laborFee, 99.999)
  }
  assert.equal(toContractExportRecord(row).versionFee, 1.23)
})

test('export skips oversized attachments instead of failing the workbook', () => {
  const source = fs.readFileSync(new URL('./contract-export-media.ts', import.meta.url), 'utf8')
  assert.match(source, /MAX_FEISHU_MEDIA_DOWNLOAD_BYTES/)
  assert.match(source, /exportableImageBuffer/)
  assert.match(source, /buffer\.byteLength > MAX_FEISHU_MEDIA_DOWNLOAD_BYTES/)
  const workbook = fs.readFileSync(new URL('./contract-export-workbook.ts', import.meta.url), 'utf8')
  assert.match(workbook, /A stale Feishu attachment must not block the whole export/)
})

test('export body rejects empty and oversized selections', () => {
  assert.deepEqual(parseContractExportBody({ recordIds: [' a ', 'a', 'b'] }), ['a', 'b'])
  assert.throws(() => parseContractExportBody({ recordIds: [] }), /contract_export_empty/)
  assert.throws(() => parseContractExportBody({}), /contract_export_empty/)
  assert.throws(
    () => parseContractExportBody({ recordIds: Array.from({ length: MAX_CONTRACT_EXPORT_RECORDS + 1 }, (_, index) => `id-${index}`) }),
    /contract_export_too_many/,
  )
})

test('issue body always uses automatic image handling and validates approval tokens', () => {
  const attachmentId = 'a'.repeat(64)
  const sourceDigest = 'b'.repeat(64)
  const parsed = parseContractIssueBody({
    recordIds: ['contract-1'],
    imagePolicy: 'approved',
    imageApprovals: { 'contract-1': [{ attachmentId, sourceDigest }] },
  })
  assert.equal(parsed.imagePolicy, 'approved')
  assert.deepEqual(parsed.imageApprovals['contract-1'], [{ attachmentId, sourceDigest }])
  assert.equal(parseContractIssueBody({ recordIds: ['contract-1'], imagePolicy: 'none' }).imagePolicy, 'approved')
  assert.equal(parseContractIssueBody({ recordIds: ['contract-1'], imagePolicy: 'pending' }).imagePolicy, 'approved')
  assert.equal(parseContractIssueBody({ recordIds: ['contract-1'] }).imagePolicy, 'approved')
  assert.throws(() => parseContractIssueBody({
    recordIds: ['contract-1'],
    imagePolicy: 'approved',
    imageApprovals: { 'contract-1': [{ attachmentId: 'not-a-digest', sourceDigest }] },
  }), /contract_export_empty/)
})

test('issue image approvals must match every readable candidate exactly', () => {
  const attachmentId = 'c'.repeat(64)
  const sourceDigest = 'd'.repeat(64)
  const expected = expectedIssueImageApprovals([{ attachmentId, sourceDigest }])
  assert.equal(staleIssueImageApprovals(expected, [{ attachmentId, sourceDigest }]), false)
  assert.equal(staleIssueImageApprovals(expected, []), true)
  assert.equal(staleIssueImageApprovals(expected, [{ attachmentId, sourceDigest: 'e'.repeat(64) }]), true)
  assert.equal(staleIssueImageApprovals(expected, [
    { attachmentId, sourceDigest },
    { attachmentId: 'f'.repeat(64), sourceDigest },
  ]), true)
})

test('purchase and supplier-contract records can share one supplier-contract export', () => {
  assert.equal(contractExportMode([{ skip_labor_confirmation: true }, { skip_labor_confirmation: true }]), 'purchase')
  assert.equal(contractExportMode([{ skip_labor_confirmation: false }, { skip_labor_confirmation: null }]), 'supplier-contract')
  assert.equal(contractExportMode([{ skip_labor_confirmation: true }, { skip_labor_confirmation: false }]), 'supplier-contract')
})

test('contract issue requires supplier names present in the active roster', () => {
  assert.deepEqual(missingContractSuppliers(['甲厂', '甲厂', '  '], ['甲厂', '乙厂']), [])
  assert.deepEqual(missingContractSuppliers(['甲厂', '停用供应商'], ['甲厂']), ['停用供应商'])
})

test('export snapshot uses confirmed labor fee and supplier plate fee', () => {
  const row = {
    id: 'c-1',
    production_quote_id: 'pq-1',
    feishu_record_id: 'rec-1',
    supplier_name: '测试供应商',
    purchaser_name: '采购员',
    final_price: '12.5',
    final_plate_fee: null,
    fields: {
      材质: 'S925',
      SKU: 'GZR-1',
      生产要求: '抛光',
      数量: '8',
      工费: '9',
      给供应商的版费: '3',
      订单类型: '大货',
      跟单员: '跟单甲',
      报价备注: '加急',
    },
  } as unknown as LaborQueryRow
  const record = toContractExportRecord(row, null, '电镀加急')
  assert.equal(record.laborFee, 12.5)
  assert.equal(record.versionFee, 3)
  assert.equal(record.handler, '跟单甲')
  assert.equal(record.quantity, 8)
  assert.equal(record.quoteNotes, '电镀加急')
  assert.equal(record.orderType, '大货')
  assert.equal(toContractExportRecord(row).quoteNotes, '')
  assert.deepEqual(toContractExportRecord(row).supplierRemarkImages, [])
  assert.deepEqual(
    toContractExportRecord(
      {
        ...row,
        fields: { ...row.fields as Record<string, unknown>, 报价员备注图片: [{ file_token: 'quoter-img' }] },
      } as unknown as LaborQueryRow,
      null,
      '电镀加急',
      [{ fileToken: 'supplier-img', name: 'shot.png' }],
    ).supplierRemarkImages,
    [{ fileToken: 'supplier-img', name: 'shot.png' }],
  )
})

test('export 规格 concatenates Feishu 生产要求 text segments without extra commas', () => {
  const row = {
    id: 'c-req',
    production_quote_id: 'pq-req',
    feishu_record_id: 'rec-req',
    supplier_name: '测试供应商',
    fields: {
      材质: 'S925',
      SKU: 'APE165-P',
      生产要求: [
        { text: '耳饰\n', type: 'text' },
        { text: '材质：925纯银\n', type: 'text' },
        { text: '电镀：厚银+白金\n', type: 'text' },
        { text: '倒模件：分左右两个版\n', type: 'text' },
        { text: '锆石：5A圆形白锆1.8mm/2颗\n', type: 'text' },
        { text: '5A圆形白锆1.4mm/6颗\n', type: 'text' },
        { text: '配件：5mm花束耳堵，耳堵需有S925字印', type: 'text' },
      ],
      数量: '1',
    },
  } as unknown as LaborQueryRow
  const requirements = toContractExportRecord(row).productionRequirements
  assert.equal(
    requirements,
    '耳饰\n材质：925纯银\n电镀：厚银+白金\n倒模件：分左右两个版\n锆石：5A圆形白锆1.8mm/2颗\n5A圆形白锆1.4mm/6颗\n配件：5mm花束耳堵，耳堵需有S925字印',
  )
  assert.doesNotMatch(requirements, /^,/m)
  assert.doesNotMatch(requirements, /\n,/)
})

test('export 规格 falls back like labor detail when 生产要求 is empty', () => {
  const row = {
    id: 'c-empty-req',
    production_quote_id: 'pq-empty-req',
    feishu_record_id: 'rec-empty-req',
    supplier_name: '军盛纯银',
    fields: {
      材质: 'S925',
      SKU: 'MOR52-P-9',
      生产要求: null,
      数量: '15',
    },
  } as unknown as LaborQueryRow
  assert.equal(toContractExportRecord(row).productionRequirements, '')
  assert.equal(toContractExportRecord(row, {
    payload: { fields: { 产品描述: '闭口戒指\n材质：S925银' } },
    final_amount: null,
  }).productionRequirements, '闭口戒指\n材质：S925银')
  assert.equal(toContractExportRecord(row, {
    payload: { fields: { 生产要求: '关联报价生产要求', 产品描述: '珠宝报价产品描述' } },
    final_amount: null,
  }).productionRequirements, '关联报价生产要求')
  assert.equal(toContractExportRecord({
    ...row,
    fields: { 材质: 'S925', SKU: 'MOR52-P-9', 生产要求: '新报价单生产要求', 数量: '15' },
  } as unknown as LaborQueryRow, {
    payload: { fields: { 产品描述: '珠宝报价产品描述' } },
    final_amount: null,
  }).productionRequirements, '新报价单生产要求')
})

test('export material follows labor detail fallback to related quote and calculation', () => {
  const row = {
    id: 'c-yujinfu',
    production_quote_id: 'pq-yujinfu',
    feishu_record_id: 'rec-yujinfu',
    supplier_name: '广州番禺玉锦福',
    fields: { 修改供应商: '广州番禺玉锦福', SKU: 'GSR1550-P-8' },
  } as unknown as LaborQueryRow
  assert.equal(toContractExportRecord(row).material, '')
  assert.equal(toContractExportRecord(row, {
    payload: { fields: { 材质: 'S925' } },
    final_amount: null,
  }).material, 'S925')
  assert.equal(toContractExportRecord(row, {
    payload: { fields: {} },
    final_amount: null,
    calculation_inputs: { inputs: { fields: { 材质: 'S925' } } },
  }).material, 'S925')
  assert.equal(toContractExportRecord({
    ...row,
    fields: { ...row.fields as Record<string, unknown>, 材质: '铜' },
  } as LaborQueryRow, {
    payload: { fields: { 材质: 'S925' } },
    final_amount: null,
  }).material, '铜')
})

test('export leaves 银价 blank and fills weights from labor detail', () => {
  const row = {
    id: 'c-silver',
    production_quote_id: 'pq-silver',
    feishu_record_id: 'rec-silver',
    supplier_name: '广州番禺玉锦福',
    fields: { 修改供应商: '广州番禺玉锦福', SKU: 'GSE2586-P-0.1U', 数量: '2' },
  } as unknown as LaborQueryRow
  const record = toContractExportRecord(row, {
    payload: { fields: { 材质: 'S925', 银价: '16', 倒模重量: '1.2', 半成品重量: '0.8' } },
    final_amount: null,
    calculation_inputs: {
      inputs: {
        fields: { 材质: 'S925', 银价: '16', 倒模重量: '1.2', 半成品重量: '0.8' },
        rows: [{ groupKey: '石头明细', fieldValues: { stoneWeight: '0.3', quantity: '2' } }],
      },
    },
  })
  assert.equal(record.silverPrice, '')
  assert.equal(record.stoneWeight, 0.6)
  assert.equal(record.singleSilverWeight, 2)
  assert.equal(record.totalSilverWeight, 4)
})

test('purchase export uses production-order follower fields and gold calculation snapshot', () => {
  const row = {
    id: 'c-purchase-gold',
    production_quote_id: 'pq-purchase-gold',
    feishu_record_id: 'rec-purchase-gold',
    production_record_id: 'prod-purchase-gold',
    supplier_name: '金供应商',
    final_price: '12',
    final_plate_fee: null,
    skip_labor_confirmation: true,
    production_order_payload: {
      followerSku: 'FOLLOW-SKU',
      followerRequirements: '跟单生产要求',
      cadImages: [{ file_token: 'cad-1' }],
    },
    fields: { 修改供应商: '金供应商', 材质: '18K', SKU: 'OLD-SKU', 生产要求: '旧生产要求', 数量: '2' },
  } as unknown as LaborQueryRow
  const record = toPurchaseExportRecord(row, {
    payload: { fields: { 材质: '18K' } },
    final_amount: '1234',
    calculation_inputs: {
      inputs: { fields: { 材质: '18K', 足金金价: '800', 倒模重量: '1.2', 半成品重量: '0.3' }, rows: [] },
      breakdown: { 补口费: 3.2 },
      result: 1234,
    },
  })
  assert.equal(record.followerSku, 'FOLLOW-SKU')
  assert.equal(record.followerRequirements, '跟单生产要求')
  assert.equal(record.goldWeight, 1.5)
  assert.equal(record.totalGoldWeight, 3)
  assert.equal(record.fineness, '18K')
  assert.equal(record.goldPrice, 800)
  assert.equal(record.chainLossToGold, 0.755 * 1.11)
  assert.equal(record.supplementFee, 3.2)
  assert.equal(record.singleTotalPrice, 1234)
  assert.deepEqual(record.cadImages.map((item) => item.fileToken), ['cad-1'])
})

test('purchase export selects CAD first and falls back to product images when CAD is absent', () => {
  const row = {
    id: 'purchase', production_quote_id: 'pq', labor_status: '审核通过',
    production_order_payload: { cadImages: [], productImages: [{ asset_id: 'product-1' }] },
    fields: { CAD图: [], 产品图: [{ asset_id: 'product-2' }] },
  } as unknown as LaborQueryRow
  assert.deepEqual(selectedImages(toPurchaseExportRecord(row).cadImages), [{ fileToken: 'product-1', name: undefined, kind: 'product' }])
  assert.deepEqual(selectedImages(toPurchaseExportRecord({ ...row, fields: { CAD图: [{ asset_id: 'cad-1' }], 产品图: [{ asset_id: 'product-2' }] } }).cadImages),
    [{ fileToken: 'cad-1', name: undefined, kind: 'cad' }])
  assert.deepEqual(selectedImages(toPurchaseExportRecord({ ...row, production_order_payload: { cadImages: [], productImages: [] } }).cadImages),
    [{ fileToken: 'product-2', name: undefined, kind: 'product' }])
  assert.deepEqual(toPurchaseExportRecord({ ...row, production_order_payload: { cadImages: [], productImages: [] }, fields: {} }).cadImages, [])
})

test('system production contract exports use final confirmation images in the CAD column', () => {
  const row = {
    id: 'system-final', production_quote_id: 'pq-system-final', production_source_origin: 'local_production_order',
    production_order_payload: {
      finalConfirmationImages: [{ asset_id: 'final-1', name: '最终确认图.png' }],
      cadImages: [{ asset_id: 'cad-1' }], productImages: [{ asset_id: 'product-1' }],
    },
    fields: { CAD图: [{ asset_id: 'legacy-cad' }], LOGO图: [{ asset_id: 'legacy-logo' }] },
  } as unknown as LaborQueryRow
  const expected = [{ fileToken: 'final-1', name: '最终确认图.png', kind: 'cad' }]
  assert.deepEqual(selectedImages(toContractExportRecord(row).cadImages), expected)
  assert.deepEqual(selectedImages(toPurchaseExportRecord(row).cadImages), expected)
})

test('non-system and missing-final-image exports keep the existing CAD fallback', () => {
  const row = {
    id: 'legacy-final', production_quote_id: 'pq-legacy-final', production_source_origin: 'feishu',
    production_order_payload: { finalConfirmationImages: [{ asset_id: 'final-ignored' }], cadImages: [{ asset_id: 'cad-1' }] },
    fields: { CAD图: [{ asset_id: 'legacy-cad' }] },
  } as unknown as LaborQueryRow
  assert.deepEqual(toPurchaseExportRecord(row).cadImages.map((item) => item.fileToken), ['cad-1'])
  assert.deepEqual(toPurchaseExportRecord({ ...row, production_source_origin: 'local_production_order', production_order_payload: { finalConfirmationImages: [], cadImages: [{ asset_id: 'cad-1' }] } }).cadImages.map((item) => item.fileToken), ['cad-1'])
})

test('purchase workbook embeds the fallback product image in the CAD column', async () => {
  const row = {
    id: 'purchase', production_quote_id: 'pq', labor_status: '审核通过', supplier_name: '易发配件',
    production_order_payload: { cadImages: [], productImages: [{ asset_id: 'product-1' }] },
    fields: { CAD图: [], SKU: 'SKU-1', 数量: 1 },
  } as unknown as LaborQueryRow
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aXcAAAAASUVORK5CYII=', 'base64')
  const requested: string[] = []
  const result = await createPurchaseWorkbook([toPurchaseExportRecord(row)], {
    loadImage: async (ref) => { requested.push(ref.fileToken); return { buffer: png, contentType: 'image/png' } },
  })
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  const images = workbook.getWorksheet('易发配件')!.getImages()
  assert.deepEqual(requested, ['product-1'])
  assert.equal(images.length, 1)
  assert.equal(images[0]!.range.tl.nativeCol, 2)
  assert.equal(images[0]!.range.tl.nativeRow, 3)
})

test('contract-only purchase workbook skips image loading and media', async () => {
  const row = {
    id: 'purchase-contract-only', production_quote_id: 'pq', labor_status: '审核通过', supplier_name: '易发配件',
    production_order_payload: { cadImages: [{ asset_id: 'must-not-load' }], productImages: [] },
    fields: { CAD图: [], SKU: 'SKU-1', 数量: 1 },
  } as unknown as LaborQueryRow
  const requested: string[] = []
  const result = await createPurchaseWorkbook([toPurchaseExportRecord(row)], {
    includeImages: false,
    loadImage: async (ref) => { requested.push(ref.fileToken); return null },
  })
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  assert.deepEqual(requested, [])
  assert.equal(workbook.getWorksheet('易发配件')!.getImages().length, 0)
})

test('approved contract and purchase exports use frozen requirements, including empty values', () => {
  for (const value of ['报价员已编辑要求', '']) {
    const row = {
      id: 'approved', production_quote_id: 'approved-pq', labor_status: '审核通过',
    fields: { SKU: '报价员确认 SKU', 生产要求: value, 数量: '1' },
    production_order_payload: { followerSku: '跟单后来修改 SKU', followerRequirements: '跟单后来修改要求' },
    } as unknown as LaborQueryRow
    const related = { payload: { fields: { 生产要求: '关联报价后来修改' } } }
    assert.equal(toContractExportRecord(row, related).productionRequirements, value)
    assert.equal(toContractExportRecord(row, related).sku, '报价员确认 SKU')
    assert.equal(toPurchaseExportRecord(row, related).followerRequirements, value)
    assert.equal(toPurchaseExportRecord(row, related).followerSku, '报价员确认 SKU')
  }
})

test('silver blank remark follows the production requirements exported by each contract type', () => {
  const approved = {
    id: 'silver-contract', production_quote_id: 'silver-pq', labor_status: '审核通过',
    fields: { 生产要求: '请使用我们提供银胚制作', 数量: '1' },
    production_order_payload: { followerRequirements: '跟单初始要求' },
  } as unknown as LaborQueryRow
  assert.equal(toContractExportRecord(approved, null, '正常备注').quoteNotes, '正常备注\n不消耗银库存')
  assert.equal(toPurchaseExportRecord(approved, null, '正常备注').quoteNotes, '正常备注\n不消耗银库存')

  const purchase = {
    ...approved,
    labor_status: '报价处理',
    fields: { 生产要求: '', 数量: '1' },
    production_order_payload: { followerRequirements: '我们提供银胚' },
  } as unknown as LaborQueryRow
  assert.equal(toPurchaseExportRecord(purchase, null).quoteNotes, '不消耗银库存')
})

test('export 图片 uses 产品图 and 包装图 only for 设计开发不锈钢', () => {
  assert.equal(contractExportUsesProductPackagingImages('不锈钢', true), true)
  assert.equal(contractExportUsesProductPackagingImages(' 不锈钢 ', true), true)
  assert.equal(contractExportUsesProductPackagingImages('不锈钢', false), false)
  assert.equal(contractExportUsesProductPackagingImages('S925', true), false)
  assert.equal(contractExportUsesProductPackagingImages('18K', true), false)
  const images = {
    产品图: [
      { attachmentToken: 'prod-1', name: 'image3.jpeg', extra: '{"bitablePerm":{}}' },
      { file_token: 'prod-2', name: 'image6.png' },
    ],
    包装图: [{ asset_id: 'pkg-1', name: 'pack.png' }],
    LOGO图: [{ file_token: 'logo-1', name: 'logo.png' }],
    CAD图: [{ attachmentToken: 'prod-1', name: 'dup.jpeg' }, { file_token: 'cad-1', name: 'cad.png' }],
  }
  const designDevStainless = {
    id: 'c-img',
    production_quote_id: 'pq-img',
    feishu_record_id: 'rec-img',
    supplier_name: '骏娅不锈钢',
    fields: { 材质: '不锈钢', SKU: 'STKR31-P-9', 设计开发上传: true, ...images },
  } as unknown as LaborQueryRow
  assert.deepEqual(selectedImages(toContractExportRecord(designDevStainless).cadImages), [
    { fileToken: 'prod-1', name: 'image3.jpeg', extra: '{"bitablePerm":{}}', kind: 'product' },
    { fileToken: 'prod-2', name: 'image6.png', kind: 'product' },
    { fileToken: 'pkg-1', name: 'pack.png', kind: 'packaging' },
  ])
  assert.deepEqual(toContractExportRecord(designDevStainless, {
    payload: { fields: { 材质: 'S925' } },
    final_amount: null,
  }).cadImages.map((item) => item.fileToken), ['prod-1', 'prod-2', 'pkg-1'])
  assert.deepEqual(toContractExportRecord({
    ...designDevStainless,
    fields: { SKU: 'STKR31-P-9', 设计开发上传: true, ...images },
  } as unknown as LaborQueryRow, {
    payload: { fields: { 材质: '不锈钢' } },
    final_amount: null,
  }).cadImages.map((item) => item.fileToken), ['prod-1', 'prod-2', 'pkg-1'])
  assert.deepEqual(toContractExportRecord({
    ...designDevStainless,
    fields: { 材质: '不锈钢', SKU: 'STKR31-P-9', 设计开发上传: true, 产品图: images.产品图 },
  } as unknown as LaborQueryRow).cadImages.map((item) => item.kind), ['product', 'product'])
  assert.deepEqual(selectedImages(toContractExportRecord({
    ...designDevStainless,
    fields: { 材质: '不锈钢', SKU: 'GGR41-18K-6', ...images },
  } as unknown as LaborQueryRow).cadImages), [
    { fileToken: 'logo-1', name: 'logo.png', kind: 'logo' },
    { fileToken: 'prod-1', name: 'dup.jpeg', kind: 'cad' },
    { fileToken: 'cad-1', name: 'cad.png', kind: 'cad' },
  ])
  assert.deepEqual(toContractExportRecord({
    ...designDevStainless,
    fields: { 材质: '18K', SKU: 'STKR31-18K-9', 设计开发上传: true, ...images },
  } as unknown as LaborQueryRow).cadImages.map((item) => item.kind), ['logo', 'cad', 'cad'])
})

test('export 图片 for non-stainless stays LOGO then CAD', () => {
  const images = {
    产品图: [{ attachmentToken: 'prod-1', name: 'image3.jpeg' }],
    包装图: [{ asset_id: 'pkg-1', name: 'pack.png' }],
    LOGO图: [{ file_token: 'logo-1', name: 'logo.png' }],
    CAD图: [{ file_token: 'cad-1', name: 'cad.png' }, { file_token: 'logo-1', name: 'dup.png' }],
  }
  const row = {
    id: 'c-silver-img',
    production_quote_id: 'pq-silver-img',
    feishu_record_id: 'rec-silver-img',
    supplier_name: '自营纯银',
    fields: { 材质: 'S925', ...images },
  } as unknown as LaborQueryRow
  assert.deepEqual(selectedImages(toContractExportRecord(row).cadImages), [
    { fileToken: 'logo-1', name: 'logo.png', kind: 'logo' },
    { fileToken: 'cad-1', name: 'cad.png', kind: 'cad' },
  ])
  assert.deepEqual(toContractExportRecord({
    ...row,
    fields: { 材质: '铜', ...images },
  } as unknown as LaborQueryRow).cadImages.map((item) => item.fileToken), ['logo-1', 'cad-1'])
})

test('export 图片 stays empty when the material-specific attachments are missing', () => {
  const row = {
    id: 'c-no-img',
    production_quote_id: 'pq-no-img',
    feishu_record_id: 'rec-no-img',
    supplier_name: '骏娅不锈钢',
    fields: { 材质: '不锈钢', SKU: 'STKR31-P-9' },
  } as unknown as LaborQueryRow
  assert.deepEqual(toContractExportRecord(row).cadImages, [])
  assert.deepEqual(toContractExportRecord({
    ...row,
    fields: { 材质: 'S925', SKU: 'GZR-1' },
  } as unknown as LaborQueryRow).cadImages, [])
})

test('export 类型 maps Feishu 订单类型 option ids instead of writing opt ids', () => {
  const row = {
    id: 'c-2',
    production_quote_id: 'pq-2',
    feishu_record_id: 'rec-2',
    supplier_name: '测试供应商',
    fields: { 订单类型: ['opt8j6VRYm'] },
  } as unknown as LaborQueryRow
  assert.equal(toContractExportRecord(row).orderType, '大货')
  assert.equal(toContractExportRecord({ ...row, fields: { 订单类型: ['opt6hDLCw1'] } } as unknown as LaborQueryRow).orderType, '样品')
})

test('same snapshot fails closed when contract status changes under lock', () => {
  const row = { id: 'c-1', labor_status: '审核通过', contract_status: '未下发' } as LaborQueryRow
  const previous = [row]
  assert.equal(sameContractExportSnapshot(previous, [{ ...row }]), true)
  assert.equal(sameContractExportSnapshot(previous, [{ ...row, contract_status: null }]), true)
  assert.equal(sameContractExportSnapshot(previous, [{ ...row, contract_status: '已下发' }]), false)
  assert.equal(sameContractExportSnapshot(previous, [{ ...row, labor_status: '老板审核' }]), false)
  assert.equal(sameContractExportSnapshot(previous, [{ ...row, contract_status: '已撤回' }]), false)
  assert.equal(sameContractExportSnapshot(previous, []), false)
})

test('export writes Excel before the database transaction and registers /export first', () => {
  const source = fs.readFileSync(new URL('./contract-export.ts', import.meta.url), 'utf8')
  const relatedLoad = source.indexOf('await loadRelatedQuotes(')
  const notesLoad = source.indexOf('await loadContractExportSupplierNotes(')
  const workbookCall = source.indexOf('await (input.createUnifiedWorkbook ?? createUnifiedSupplierContractWorkbook)')
  const begin = source.indexOf('await finalizeContractExport(')
  assert.ok(relatedLoad >= 0 && relatedLoad < notesLoad && notesLoad < workbookCall && workbookCall < begin)
  const mapping = fs.readFileSync(new URL('./contract-export-mapping.ts', import.meta.url), 'utf8')
  const commit = fs.readFileSync(new URL('./contract-export-commit.ts', import.meta.url), 'utf8')
  const downloadOnly = commit.indexOf("if (operation === 'export')")
  const allocateBatch = commit.indexOf('nextPurchaseBatchNo(client, exportedAt)')
  const archive = commit.indexOf('insertContractExportArchive(client')
  assert.ok(downloadOnly >= 0 && allocateBatch > downloadOnly && archive > allocateBatch)
  assert.match(commit, /purchaseBatchNo,\s+asset: persisted/)
  assert.match(mapping, /contractExportWeightFields\(/)
  const route = fs.readFileSync(new URL('./contract-export-route.ts', import.meta.url), 'utf8')
  assert.match(route, /filename\*=UTF-8''/)
  assert.match(commit, /合同导出时间: exportedAt\.getTime\(\)/)
  assert.match(commit, /insertNewQuoteFieldUpdate\(/)
  assert.match(commit, /enqueueProductionOrderFieldUpdate\(/)
  assert.match(commit, /productionProcurementOrderedAtFields\(exportedAt\)/)
  const laborOutbox = fs.readFileSync(new URL('./labor-outbox.ts', import.meta.url), 'utf8')
  assert.match(laborOutbox, /pickFeishuNewQuoteUpdateFields\(input\.fields\)/)
  assert.match(commit, /'contract\.export', 'supplier_contract'/)
  assert.match(commit, /action: 'contract\.export\.save'/)
  assert.match(commit, /persistContractExportFile/)
  assert.match(commit, /effectiveContractStatus\(row\.contract_status\)/)
  assert.match(commit, /insertContractExportArchive/)
  assert.match(commit, /fs\.unlink/)
  assert.match(source, /notes\?\.images \?\? \[\]/)
  assert.doesNotMatch(source, /报价员备注图片/)
  const routes = fs.readFileSync(new URL('./contract-routes.ts', import.meta.url), 'utf8')
  assert.ok(routes.indexOf('registerContractExportRoute') < routes.indexOf('registerContractReadRoutes'))
})
