import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import type { Pool } from 'pg'
import { laborProductionRequirements, loadRelatedQuote, loadRelatedQuotes, mapContractList, mapLaborDetail, mapLaborList, quoteInfoEstimatedCost, quoteInfoPurchaseCost, splitLaborStatusFilter, summaryFromContractCounts, summaryFromCounts } from './labor-workspace-map.js'
import type { LaborQueryRow } from './labor-workspace-access.js'

test('splitLaborStatusFilter keeps summary independent of selected labor status', () => {
  const base = ['pq.deleted_at IS NULL', 'l.deleted_at IS NULL', 'pq.effective_quoter_union_id = $1']
  const values = ['on-quoter']
  const split = splitLaborStatusFilter(base, values, '审核通过')
  assert.equal(split.summaryWhere, base.join(' AND '))
  assert.deepEqual(split.summaryValues, ['on-quoter'])
  assert.match(split.listWhere, /pq\.labor_status = \$2/)
  assert.deepEqual(split.listValues, ['on-quoter', '审核通过'])
  assert.doesNotMatch(split.summaryWhere, /labor_status =/)
})

test('splitLaborStatusFilter leaves list and summary identical when status is empty', () => {
  const base = ['pq.deleted_at IS NULL']
  const split = splitLaborStatusFilter(base, [], '')
  assert.equal(split.listWhere, 'pq.deleted_at IS NULL')
  assert.equal(split.summaryWhere, 'pq.deleted_at IS NULL')
  assert.deepEqual(split.listValues, [])
  assert.deepEqual(split.summaryValues, [])
})

test('labor list thumbnail falls back to packaging when product images are empty', () => {
  const row = {
    id: 'l-pack',
    production_quote_id: 'pq-pack',
    feishu_record_id: 'rec-labor-pack',
    production_record_id: 'rec-po',
    supplier_name: '供应商甲',
    labor_type: '原始工费',
    labor_status: '报价处理',
    contract_status: null,
    quoter_union_id: 'on-dev',
    quoter_name: '设计开发',
    purchaser_union_id: null,
    purchaser_name: null,
    final_amount: 0,
    final_price: 3.5,
    final_plate_fee: null,
    sync_status: 'synced',
    updated_at: '2026-09-22T00:00:00.000Z',
    created_at: '2026-09-22T00:00:00.000Z',
    fields: {
      包装图: [{ asset_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', name: 'pack.png' }],
    },
  } as LaborQueryRow
  const listed = mapLaborList(row)
  const detail = mapLaborDetail(row)
  assert.match(listed.image ?? '', /aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee/)
  assert.equal(detail.packagingImages[0]?.name, 'pack.png')
  assert.equal(detail.productImages.length, 0)
})

test('labor detail maps design-dev gram weight and upload flag', () => {
  const row = {
    id: 'l-dev',
    production_quote_id: 'pq-dev',
    feishu_record_id: 'rec-labor',
    production_record_id: 'rec-po',
    supplier_name: '供应商甲',
    labor_type: '原始工费',
    labor_status: '报价处理',
    contract_status: null,
    quoter_union_id: 'on-dev',
    quoter_name: '设计开发',
    purchaser_union_id: null,
    purchaser_name: null,
    final_amount: 0,
    final_price: 3.5,
    final_plate_fee: null,
    sync_status: 'synced',
    updated_at: '2026-09-22T00:00:00.000Z',
    created_at: '2026-09-22T00:00:00.000Z',
    fields: { 克重: '1.68', 设计开发上传: true, 材质: '不锈钢' },
  } as LaborQueryRow
  const mapped = mapLaborDetail(row)
  assert.equal(mapped.gramWeight, '1.68')
  assert.equal(mapped.designDevUpload, true)
  assert.equal(mapped.material, '不锈钢')
  assert.equal(mapLaborDetail({ ...row, fields: { 材质: 'S925' } }).designDevUpload, false)
})

test('labor detail editable fields reuse the client save whitelist', () => {
  const source = fs.readFileSync(new URL('./labor-workspace-map.ts', import.meta.url), 'utf8')
  assert.match(source, /editableFields: \[\.\.\.LABOR_EDITABLE_FIELDS\]/)
})

test('labor detail exposes its authorized scope projection and defaults older rows to regular', () => {
  const row = { fields: {} } as LaborQueryRow
  assert.equal(mapLaborDetail(row).recordScope, 'regular')
  assert.equal(mapLaborDetail({ ...row, record_scope: 'test' }).recordScope, 'test')
  assert.equal(mapLaborDetail({ ...row, record_scope: 'regular' }).recordScope, 'regular')
})

test('contract list mapping uses supplier-contracts image base and contract entry time', () => {
  const source = fs.readFileSync(new URL('./labor-workspace-map.ts', import.meta.url), 'utf8')
  assert.match(source, /export function mapContractList/)
  assert.match(source, /mapLaborList\(row, '\/api\/supplier-contracts'\)/)
  assert.match(source, /row\.owner_confirmed_at/)
  assert.match(source, /exportedAt: fieldDisplayTime\(fields\.合同导出时间\)/)
  assert.match(source, /finalPrice: numericOrNull\(row\.final_price\)/)
  assert.match(source, /finalAmount: numericOrNull\(row\.final_price\)/)
  assert.match(source, /finalPlateFee: row\.legacy_labor_id \? numericOrNull\(row\.final_plate_fee\)/)
})

test('labor detail order quantity uses production 数量, not jewelry 报价数量 or 产品描述', () => {
  const row = {
    id: 'l-1',
    production_quote_id: 'pq-1',
    feishu_record_id: 'rec-labor',
    production_record_id: null,
    supplier_name: null,
    labor_type: null,
    labor_status: '报价处理',
    contract_status: null,
    quoter_union_id: null,
    quoter_name: null,
    purchaser_union_id: null,
    purchaser_name: null,
    final_amount: 0,
    final_price: null,
    final_plate_fee: null,
    sync_status: 'synced',
    updated_at: '2026-09-14T00:00:00.000Z',
    created_at: '2026-09-14T00:00:00.000Z',
    fields: { 数量: '' },
  } as LaborQueryRow
  const recognized = mapLaborDetail(row, {
    payload: { fields: { 产品描述: '数量：50对', 识别结果: JSON.stringify({ 报价数量: '100对' }) } },
    final_amount: null,
  })
  const described = mapLaborDetail(row, {
    payload: { fields: { 产品描述: '数量：100对' } },
    final_amount: null,
  })
  const fromQuantity = mapLaborDetail({ ...row, fields: { 数量: '60' } }, {
    payload: { fields: { 报价数量: '8', 产品描述: '数量：100对' } },
    final_amount: null,
  })
  const localOverride = mapLaborDetail({ ...row, fields: { 数量: '60', 下单数量: '70' } }, {
    payload: { fields: { 报价数量: '8' } },
    final_amount: null,
  })
  const legacyOverride = mapLaborDetail({ ...row, fields: { 数量: '60', 报价数量: '55' } }, {
    payload: { fields: { 报价数量: '8' } },
    final_amount: null,
  })
  assert.equal(recognized.quoteQuantity, null)
  assert.equal(recognized.quantity, null)
  assert.equal(described.quoteQuantity, null)
  assert.equal(fromQuantity.quoteQuantity, '60')
  assert.equal(fromQuantity.quantity, '60')
  assert.equal(localOverride.quoteQuantity, '70')
  assert.equal(legacyOverride.quoteQuantity, '55')
})

test('labor detail SKU stays on the production quote and ignores jewelry quote SKU', () => {
  const row = {
    id: 'l-sku',
    production_quote_id: 'pq-sku',
    feishu_record_id: 'rec-labor-sku',
    production_record_id: null,
    supplier_name: null,
    labor_type: null,
    labor_status: '报价处理',
    contract_status: null,
    quoter_union_id: null,
    quoter_name: null,
    purchaser_union_id: null,
    purchaser_name: null,
    final_amount: 0,
    final_price: null,
    final_plate_fee: null,
    sync_status: 'synced',
    updated_at: '2026-09-15T00:00:00.000Z',
    created_at: '2026-09-15T00:00:00.000Z',
    fields: { SKU: 'ORDER-SKU' },
  } as LaborQueryRow
  const fromOrder = mapLaborDetail(row, {
    payload: { fields: { SKU: 'QUOTE-SKU' } },
    final_amount: null,
  })
  const missingOrderSku = mapLaborDetail({ ...row, fields: {} }, {
    payload: { fields: { SKU: 'QUOTE-SKU' } },
    final_amount: null,
  })
  assert.equal(fromOrder.sku, 'ORDER-SKU')
  assert.equal(missingOrderSku.sku, null)
})

test('labor detail production requirements prefer inbound payload over related jewelry quote', () => {
  const row = {
    id: 'l-req',
    production_quote_id: 'pq-req',
    feishu_record_id: 'rec-labor-req',
    production_record_id: null,
    supplier_name: null,
    labor_type: '原始工费',
    labor_status: '报价处理',
    contract_status: null,
    quoter_union_id: null,
    quoter_name: null,
    purchaser_union_id: null,
    purchaser_name: null,
    final_amount: 0,
    final_price: null,
    final_plate_fee: null,
    sync_status: 'synced',
    updated_at: '2026-09-15T00:00:00.000Z',
    created_at: '2026-09-15T00:00:00.000Z',
    fields: { 生产要求: '白贝珠AA02-W-10mm' },
  } as LaborQueryRow
  const related = {
    payload: { fields: { 生产要求: '关联报价生产要求', 产品描述: '珠宝报价产品描述' } },
    final_amount: null,
  }
  const saved = mapLaborDetail(row, related)
  assert.equal(saved.productionRequirements, '白贝珠AA02-W-10mm')
  const unsaved = mapLaborDetail({ ...row, fields: {} }, related)
  assert.equal(unsaved.productionRequirements, '关联报价生产要求')
  const fromDescription = mapLaborDetail({ ...row, fields: {} }, {
    payload: { fields: { 产品描述: '珠宝报价产品描述' } },
    final_amount: null,
  })
  assert.equal(fromDescription.productionRequirements, '珠宝报价产品描述')
  assert.equal(laborProductionRequirements({}, { 产品描述: '珠宝报价产品描述' }), '珠宝报价产品描述')
})

test('labor and contract lists use the same 生产要求 fallback as detail', () => {
  const row = {
    id: 'l-list-req',
    production_quote_id: 'pq-list-req',
    feishu_record_id: 'rec-labor-list-req',
    production_record_id: null,
    supplier_name: null,
    labor_type: '原始工费',
    labor_status: '报价处理',
    contract_status: '未下发',
    quoter_union_id: null,
    quoter_name: null,
    purchaser_union_id: null,
    purchaser_name: null,
    final_amount: 0,
    final_price: null,
    final_plate_fee: null,
    sync_status: 'synced',
    updated_at: '2026-09-24T00:00:00.000Z',
    created_at: '2026-09-24T00:00:00.000Z',
    fields: {},
    list_production_requirements: '珠宝报价产品描述',
  } as LaborQueryRow
  assert.equal(mapLaborList(row).productionRequirements, '珠宝报价产品描述')
  assert.equal(mapContractList(row).productionRequirements, '珠宝报价产品描述')
  assert.equal(mapLaborList({ ...row, fields: { 生产要求: '新报价单生产要求' } }).productionRequirements, '新报价单生产要求')
  assert.equal(mapLaborList({ ...row, list_production_requirements: null }).productionRequirements, null)
})

test('loadRelatedQuotes batches feishu record ids and skips blanks', async () => {
  const queries: unknown[][] = []
  const pool = {
    query: async (_text: string, values: unknown[]) => {
      queries.push(values)
      return { rows: [{ feishu_record_id: 'recv-1', payload: { fields: { 材质: 'S925' } }, final_amount: null }] }
    },
  }
  const related = await loadRelatedQuotes(pool as unknown as Pool, [' recv-1 ', '', null, 'recv-1'])
  assert.deepEqual(queries, [[['recv-1']]])
  assert.equal((related.get('recv-1')?.payload as { fields?: { 材质?: string } } | undefined)?.fields?.材质, 'S925')
  assert.equal((await loadRelatedQuotes(pool as unknown as Pool, ['', null])).size, 0)
  assert.equal(queries.length, 1)
  assert.equal(await loadRelatedQuote(pool as never, '   '), null)
})

test('labor detail material and style prefer saved payload over related jewelry quote', () => {
  const row = {
    id: 'l-style',
    production_quote_id: 'pq-style',
    feishu_record_id: 'rec-labor-style',
    production_record_id: null,
    supplier_name: null,
    labor_type: '原始工费',
    labor_status: '报价处理',
    contract_status: null,
    quoter_union_id: null,
    quoter_name: null,
    purchaser_union_id: null,
    purchaser_name: null,
    final_amount: 0,
    final_price: null,
    final_plate_fee: null,
    sync_status: 'synced',
    updated_at: '2026-09-15T00:00:00.000Z',
    created_at: '2026-09-15T00:00:00.000Z',
    fields: { 材质: '14K', 款式: '套链（链条+吊坠）' },
  } as LaborQueryRow
  const relatedPendant = {
    payload: { fields: { 材质: 'S925', 款式: '吊坠' } },
    final_amount: null,
  }
  const saved = mapLaborDetail(row, relatedPendant)
  assert.equal(saved.material, '14K')
  assert.equal(saved.style, '套链（链条+吊坠）')
  const unsaved = mapLaborDetail({ ...row, fields: {} }, relatedPendant)
  assert.equal(unsaved.material, 'S925')
  assert.equal(unsaved.style, '吊坠')
  const legacyRow = { ...row, fields: { 材质: 'S925银', 款式: '套链（链条+吊坠）', 倒模重量: '2.5' } }
  assert.equal(mapLaborList(legacyRow).material, 'S925')
  const legacyDetail = mapLaborDetail(legacyRow, relatedPendant)
  assert.equal(legacyDetail.material, 'S925')
  assert.equal(legacyDetail.style, '套链（链条+吊坠）')
  assert.equal(legacyDetail.castingWeight, '2.5')
  assert.equal(legacyRow.fields.材质, 'S925银')
  assert.equal(mapLaborDetail({ ...row, fields: {} }, { payload: { fields: { 材质: 'S925银' } }, final_amount: null }).material, 'S925')
  assert.equal(mapLaborDetail({ ...row, fields: {} }, { payload: {}, final_amount: null, calculation_inputs: { inputs: { fields: { 材质: 'S925银' } } } }).material, 'S925')
})

test('labor and contract list mapping use SQL list_material and list_style when payload is empty', () => {
  const row = {
    id: 'l-list-style',
    production_quote_id: 'pq-list-style',
    feishu_record_id: 'rec-labor-list-style',
    production_record_id: null,
    supplier_name: null,
    labor_type: '原始工费',
    labor_status: '报价处理',
    contract_status: '未下发',
    quoter_union_id: null,
    quoter_name: null,
    purchaser_union_id: null,
    purchaser_name: null,
    final_amount: 0,
    final_price: null,
    final_plate_fee: null,
    sync_status: 'synced',
    updated_at: '2026-09-17T00:00:00.000Z',
    created_at: '2026-09-17T00:00:00.000Z',
    fields: {},
    list_material: 'S925',
    list_style: '戒指',
  } as LaborQueryRow
  const labor = mapLaborList(row)
  assert.equal(labor.material, 'S925')
  assert.equal(labor.style, '戒指')
  assert.equal(labor.urgentAt, null)
  assert.equal(mapLaborList({ ...row, urgent_at: '2026-09-24T08:00:00.000Z' }).urgentAt, '2026-09-24T08:00:00.000Z')
  const contract = mapContractList(row)
  assert.equal(contract.material, 'S925')
  assert.equal(contract.style, '戒指')
})

test('labor detail quoteInfo is generated from the related jewelry quote', () => {
  const row = {
    id: 'l-price',
    production_quote_id: 'pq-price',
    feishu_record_id: 'rec-labor-price',
    production_record_id: null,
    supplier_name: null,
    labor_type: null,
    labor_status: '报价处理',
    contract_status: null,
    quoter_union_id: null,
    quoter_name: '工费报价员',
    purchaser_union_id: null,
    purchaser_name: null,
    final_amount: 0,
    final_price: null,
    final_plate_fee: null,
    sync_status: 'synced',
    updated_at: '2026-09-15T00:00:00.000Z',
    created_at: '2026-09-15T00:00:00.000Z',
    fields: { 报价信息: '预估成本：99\n改图费：30' },
  } as LaborQueryRow
  const mapped = mapLaborDetail(row, {
    payload: {
      fields: {
        材质: 'S925',
        银价: '15.5',
        倒模重量: '1.8',
        版费: 'BF-0008',
        报价员备注: '-',
        报价员: [{ name: '黄晓玲' }],
      },
    },
    final_amount: '81.5',
    approved_at: '2026-09-03T02:00:00.000Z',
    quoter_name: '黄晓玲',
    detail_rows: [{ id: 'plate-1', groupKey: '版费', sourceType: 'custom', auxiliaryInfo: '', unitPrice: '30', quantity: '1', subtotal: '30', note: '' }],
  })
  assert.equal(mapped.quoteInfo, [
    '银价：15.5',
    '预估银重：1.8g',
    '采购成本：81.5',
    '版费：30元不含样',
    '报价人：黄晓玲',
    '报价日期：2026/09/03',
    '报价员备注：-',
  ].join('\n'))
  const withoutRelated = mapLaborDetail(row, null)
  assert.equal(withoutRelated.quoteInfo, '预估成本：99\n改图费：30')
})

test('summaryFromCounts totals all statuses including unknown', () => {
  assert.deepEqual(
    summaryFromCounts([
      { status: '报价处理', total: 1 },
      { status: '审核通过', total: '1' },
      { status: null, total: 2 },
    ]),
    { total: 4, byStatus: { 报价处理: 1, 审核通过: 1, 未知: 2 } },
  )
})

test('labor summary keeps the all count independent from the selected category status counts', () => {
  assert.deepEqual(
    summaryFromCounts([{ status: '报价处理', total: 7 }, { status: '审核通过', total: 3 }], 18),
    { total: 18, byStatus: { 报价处理: 7, 审核通过: 3 } },
  )
})

test('contract list mapping defaults empty status and labor type', () => {
  const mapped = mapContractList({
    id: 'c-1',
    production_quote_id: 'pq-1',
    feishu_record_id: 'recvuHp6nUcvZH',
    production_record_id: null,
    supplier_name: '测试供应商',
    labor_type: null,
    labor_status: '审核通过',
    contract_status: null,
    quoter_union_id: null,
    quoter_name: null,
    purchaser_union_id: null,
    purchaser_name: null,
    final_amount: 0,
    final_price: null,
    final_plate_fee: null,
    sync_status: 'synced',
    updated_at: '2026-09-10T02:56:15.000Z',
    created_at: '2026-09-10T02:56:15.000Z',
    owner_confirmed_at: new Date('2026-10-30T02:00:00.000Z'),
    fields: { SKU: '测试SKU', 数量: '30', 工费: null, 给供应商的版费: null, 老板已确认的时间: 1_757_472_941_943, 合同导出时间: 1_757_480_000_000 },
  } as LaborQueryRow)
  assert.equal(mapped.laborType, '原始工费')
  assert.equal(mapped.contractStatus, '未下发')
  assert.equal(mapped.finalPrice, null)
  assert.equal(mapped.quantity, '30')
  assert.equal(mapped.sku, '测试SKU')
  assert.equal(mapped.material, null)
  assert.equal(mapped.style, null)
  assert.equal(mapped.ownerConfirmedAt, '2026-10-30T02:00:00.000Z')
  assert.equal(mapped.exportedAt, new Date(1_757_480_000_000).toISOString())
  assert.equal(mapContractList({
    id: 'c-2',
    production_quote_id: 'pq-2',
    feishu_record_id: 'recvUnexported',
    production_record_id: null,
    supplier_name: null,
    labor_type: '原始工费',
    labor_status: '审核通过',
    contract_status: '未下发',
    quoter_union_id: null,
    quoter_name: null,
    purchaser_union_id: null,
    purchaser_name: null,
    final_amount: 0,
    final_price: null,
    final_plate_fee: null,
    sync_status: 'synced',
    updated_at: '2026-09-10T02:56:15.000Z',
    created_at: '2026-09-10T02:56:15.000Z',
    fields: { SKU: '未导出' },
  } as LaborQueryRow).exportedAt, null)
})

test('labor list 最终价格 uses final_price, not quote calculation final_amount', () => {
  const row = {
    id: 'l-amount',
    production_quote_id: 'pq-amount',
    feishu_record_id: 'recvvhcIpNchAk',
    production_record_id: null,
    supplier_name: null,
    labor_type: '原始工费',
    labor_status: '报价处理',
    contract_status: null,
    quoter_union_id: null,
    quoter_name: null,
    purchaser_union_id: null,
    purchaser_name: null,
    final_amount: 236.11,
    final_price: 58,
    final_plate_fee: null,
    sync_status: 'synced',
    updated_at: '2026-09-15T00:00:00.000Z',
    created_at: '2026-09-15T00:00:00.000Z',
    fields: { 工费: '99' },
  } as LaborQueryRow
  assert.equal(mapLaborList(row).finalAmount, 58)
  assert.equal(mapLaborList({ ...row, final_price: null }).finalAmount, 99)
  assert.equal(mapLaborList({ ...row, final_price: null, fields: {} }).finalAmount, null)
})

test('quote info labeled amounts parse 预估成本 and 采购成本', () => {
  assert.equal(quoteInfoEstimatedCost('铜\n预估成本: 56\n报价人：蔡有妹'), 56)
  assert.equal(quoteInfoEstimatedCost('预估成本：56.5'), 56.5)
  assert.equal(quoteInfoEstimatedCost('预估成本：-'), null)
  assert.equal(quoteInfoEstimatedCost('采购成本：45.34'), null)
  assert.equal(quoteInfoPurchaseCost('采购成本：45.34'), 45.34)
  assert.equal(quoteInfoPurchaseCost('预估成本: 56'), null)
})

test('labor list 采购成本 uses related quote amount or 报价信息, not labor final_amount', () => {
  const row = {
    id: 'l-cost',
    production_quote_id: 'pq-cost',
    feishu_record_id: 'recvCost',
    production_record_id: null,
    supplier_name: null,
    labor_type: '原始工费',
    labor_status: '报价处理',
    contract_status: null,
    quoter_union_id: null,
    quoter_name: null,
    purchaser_union_id: null,
    purchaser_name: null,
    final_amount: 236.11,
    final_price: 58,
    final_plate_fee: null,
    sync_status: 'synced',
    updated_at: '2026-09-16T00:00:00.000Z',
    created_at: '2026-09-16T00:00:00.000Z',
    fields: { 报价信息: '银价：15.5\n采购成本：81.5\n版费：30元不含样' },
  } as LaborQueryRow
  assert.equal(mapLaborList(row).purchaseCost, 81.5)
  assert.equal(mapLaborList({ ...row, purchase_cost: 158.85 }).purchaseCost, 158.85)
  assert.equal(mapLaborList({ ...row, fields: {} }).purchaseCost, null)
  assert.equal(mapLaborList({ ...row, fields: { 报价信息: '采购成本：-' } }).purchaseCost, null)
})

test('labor list 版费 uses 业务报给客户的版费; only non-legacy 最终版费 falls back to supplier plate fee', () => {
  const row = {
    id: 'l-plate',
    production_quote_id: 'pq-plate',
    feishu_record_id: 'recvPlate',
    production_record_id: null,
    supplier_name: null,
    labor_type: '原始工费',
    labor_status: '报价处理',
    contract_status: null,
    quoter_union_id: null,
    quoter_name: null,
    purchaser_union_id: null,
    purchaser_name: null,
    final_amount: 0,
    final_price: null,
    final_plate_fee: 70,
    sync_status: 'synced',
    updated_at: '2026-09-16T00:00:00.000Z',
    created_at: '2026-09-16T00:00:00.000Z',
    fields: { 业务报给客户的版费: '80', 给供应商的版费: '50' },
  } as LaborQueryRow
  assert.equal(mapLaborList(row).plateFee, 80)
  assert.equal(mapLaborList(row).finalPlateFee, 70)
  assert.equal(mapLaborList({ ...row, final_plate_fee: null }).finalPlateFee, 50)
  assert.equal(mapLaborList({ ...row, legacy_labor_id: 'old-labor-1', final_plate_fee: null }).finalPlateFee, null)
  assert.equal(mapLaborList({ ...row, final_plate_fee: null, fields: {} }).plateFee, null)
  assert.equal(mapLaborList({ ...row, final_plate_fee: null, fields: {} }).finalPlateFee, null)
})

test('labor list mapping exposes payload material and style', () => {
  const mapped = mapContractList({
    id: 'c-2',
    production_quote_id: 'pq-2',
    feishu_record_id: 'recMaterial',
    production_record_id: null,
    supplier_name: null,
    labor_type: '原始工费',
    labor_status: '审核通过',
    contract_status: '未下发',
    quoter_union_id: null,
    quoter_name: null,
    purchaser_union_id: null,
    purchaser_name: null,
    final_amount: 0,
    final_price: null,
    final_plate_fee: null,
    sync_status: 'synced',
    updated_at: '2026-09-10T02:56:15.000Z',
    created_at: '2026-09-10T02:56:15.000Z',
    fields: { 材质: 'S925', 款式: '戒指' },
  } as LaborQueryRow)
  assert.equal(mapped.material, 'S925')
  assert.equal(mapped.style, '戒指')
})

test('labor detail maps salesperson, follower, purchaser and quoter separately', () => {
  const row = {
    id: 'l-people',
    production_quote_id: 'pq-people',
    feishu_record_id: 'recvvnbVRJCUF1',
    production_record_id: null,
    supplier_name: null,
    labor_type: '原始工费',
    labor_status: '报价处理',
    contract_status: null,
    quoter_union_id: 'on-quote',
    quoter_name: '黄晓玲',
    purchaser_union_id: 'on-buy',
    purchaser_name: '耿春兰',
    final_amount: 0,
    final_price: null,
    final_plate_fee: null,
    sync_status: 'synced',
    updated_at: '2026-09-16T00:00:00.000Z',
    created_at: '2026-09-16T00:00:00.000Z',
    fields: {
      跟单员: [{ union_id: 'on-follow', name: '卢雪萍', id_type: 'union_id' }],
      采购员: [{ union_id: 'on-buy', name: '耿春兰', id_type: 'union_id' }],
      业务员: [{ union_id: 'on-other-sales', name: '向太琴', id_type: 'union_id' }],
    },
  } as LaborQueryRow
  const related = {
    payload: { fields: { 业务员: [{ union_id: 'on-sales', name: '吴晓霞', id_type: 'union_id' }] } },
    final_amount: null,
  }
  const mapped = mapLaborDetail(row, related)
  const listed = mapLaborList({ ...row, list_salesperson: related.payload.fields.业务员 })
  assert.equal(listed.salesperson?.name, '吴晓霞')
  assert.equal(listed.salesperson?.unionId, 'on-sales')
  assert.equal(mapLaborList(row).salesperson?.name, '向太琴')
  assert.equal(mapLaborList({ ...row, fields: {} }).salesperson, null)
  assert.equal(mapped.salesperson?.name, '吴晓霞')
  assert.equal(mapped.salesperson?.unionId, 'on-sales')
  assert.equal(mapped.follower?.name, '卢雪萍')
  assert.equal(mapped.follower?.unionId, 'on-follow')
  assert.equal(mapped.purchaser?.name, '耿春兰')
  assert.equal(mapped.purchaser?.unionId, 'on-buy')
  assert.equal(mapped.quoter?.name, '黄晓玲')
  assert.equal(mapped.quoter?.unionId, 'on-quote')

  const noPurchaser = mapLaborDetail({
    ...row,
    purchaser_union_id: null,
    purchaser_name: null,
    fields: { 跟单员: [{ union_id: 'on-follow', name: '卢雪萍', id_type: 'union_id' }] },
  }, related)
  assert.equal(noPurchaser.purchaser, null)
  assert.equal(noPurchaser.follower?.name, '卢雪萍')

  const cleared = mapLaborDetail({ ...row, purchaser_union_id: null, purchaser_name: null, fields: { 采购员: [] } }, {
    payload: { fields: { 采购员: [{ id: 'on-old', id_type: 'union_id', name: '旧采购员' }] } }, final_amount: null,
  })
  assert.equal(cleared.purchaser, null, 'cleared roster assignment must not fall back to a related quote')

  const purchaserFromField = mapLaborDetail({ ...row, purchaser_union_id: null, purchaser_name: null }, related)
  assert.equal(purchaserFromField.purchaser?.name, '耿春兰')
  assert.equal(purchaserFromField.purchaser?.unionId, 'on-buy')

  const roleTitles = mapLaborDetail({
    ...row,
    purchaser_union_id: null,
    purchaser_name: null,
    fields: { 跟单员: '跟单员', 采购员: '采购员' },
  }, related)
  assert.equal(roleTitles.follower, null)
  assert.equal(roleTitles.purchaser, null)
})

test('contract summary counts empty and unknown statuses as 未下发', () => {
  assert.deepEqual(
    summaryFromContractCounts([
      { status: null, total: 1 },
      { status: '', total: 1 },
      { status: '未知', total: 1 },
      { status: '已下发', total: 2 },
    ]),
    { total: 5, byStatus: { 未下发: 3, 已下发: 2 } },
  )
  assert.deepEqual(
    summaryFromContractCounts([
      { status: '已撤回', total: 2 },
      { status: '未下发', total: 1 },
    ]),
    { total: 3, byStatus: { 已撤回: 2, 未下发: 1 } },
  )
})

test('contract summary keeps the all count independent from category status counts', () => {
  assert.deepEqual(
    summaryFromContractCounts([{ status: '未下发', total: 3 }, { status: '已下发', total: 2 }], 12),
    { total: 12, byStatus: { 未下发: 3, 已下发: 2 } },
  )
})


test('labor list exposes the normalized SQL order type and handles missing values', () => {
  const row = { fields: {}, list_order_type: '样品' } as LaborQueryRow
  assert.equal(mapLaborList(row).orderType, '样品')
  assert.equal(mapLaborList({ ...row, list_order_type: '' }).orderType, null)
  assert.equal(mapLaborList({ ...row, list_order_type: undefined }).orderType, null)
})
