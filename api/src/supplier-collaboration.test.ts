import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { loadConfig } from '../../shared/config.js'
import {
  buildCollaborationContractSnapshot,
  classifyCollaborationContractType,
  collaborationDigest,
} from './supplier-collaboration-snapshot.js'
import {
  collectCollaborationAttachmentRefs,
  dispatchSupplierCollaborationOutbox,
  loadCollaborationConfig,
  resolveCollaborationAttachments,
  signCollaborationRequest,
  verifyCollaborationSignature,
} from './supplier-collaboration-outbox.js'
import { registerSupplierCollaborationRoutes } from './supplier-collaboration-routes.js'
import type { LaborQueryRow } from './labor-workspace-access.js'
import { collaborationImageSources, prepareCollaborationImage, versionCollaborationImages } from './supplier-collaboration-versioned-images.js'
import type { PoolClient } from 'pg'

function bmpImage() {
  const image = Buffer.alloc(58)
  image.write('BM')
  image.writeUInt32LE(image.length, 2)
  image.writeUInt32LE(54, 10)
  image.writeUInt32LE(40, 14)
  image.writeInt32LE(1, 18)
  image.writeInt32LE(1, 22)
  image.writeUInt16LE(1, 26)
  image.writeUInt16LE(24, 28)
  image[56] = 255
  return image
}

function baseRow(overrides: Partial<LaborQueryRow & { supplier_code?: string | null }> = {}): LaborQueryRow & {
  supplier_code?: string | null
  purchaser_union_id?: string | null
  purchaser_name?: string | null
} {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    labor_id: '22222222-2222-4222-8222-222222222222',
    production_quote_id: '33333333-3333-4333-8333-333333333333',
    business_id: 'CG-202611-001',
    production_record_id: '44444444-4444-4444-8444-444444444444',
    production_order_quote_record_id: '55555555-5555-4555-8555-555555555555',
    production_source_origin: 'local_production_order',
    legacy_labor_id: null,
    production_order_payload: null,
    labor_status: '审核通过',
    contract_status: '已下发',
    skip_labor_confirmation: false,
    supplier_name: '军盛白银',
    supplier_code: 'SUP-00001',
    purchaser_union_id: 'on_buyer_1',
    purchaser_name: '采购甲',
    final_price: '12.5',
    final_plate_fee: '50',
    feishu_record_id: null,
    fields: {
      SKU: 'S925-R001',
      材质: 'S925银',
      款式: '戒指',
      下单数量: '100',
      订单类型: '大货',
      生产要求: '我们提供银胚\n按确认版生产',
      倒模重量: '2.10',
    },
    ...overrides,
  } as never
}

test('classifies all 4 contract categories according to export precedence rules', () => {
  assert.equal(
    classifyCollaborationContractType({ skipLaborConfirmation: false, supplier: '军盛', material: 'S925银' }),
    '供应商合同-银',
  )
  assert.equal(
    classifyCollaborationContractType({ skipLaborConfirmation: false, supplier: '金厂', material: '18K金' }),
    '供应商合同-非银',
  )
  assert.equal(
    classifyCollaborationContractType({ skipLaborConfirmation: true, supplier: '易发配件厂', material: '18K金' }),
    '易发配件',
  )
  assert.equal(
    classifyCollaborationContractType({ skipLaborConfirmation: true, supplier: '普通配件厂', material: '铜' }),
    '易发配件',
  )
  assert.equal(
    classifyCollaborationContractType({ skipLaborConfirmation: true, supplier: '金饰厂', material: '18K金' }),
    '金货',
  )
})

test('new sender reads the saved order type for all categories without changing the legacy payload', () => {
  const imageColumns = { 产品图: '未填写', 最终确认图片: '未填写' } as const
  for (const [supplier, material, skip, category] of [
    ['普通供应商', 'S925银', false, '供应商合同-银'], ['普通供应商', '黄铜', false, '供应商合同-非银'],
    ['易发配件', 'S925银', true, '易发配件'], ['金饰供应商', '18K金', true, '金货'],
  ] as const) {
    const row = baseRow({ supplier_name: supplier, skip_labor_confirmation: skip, fields: { 材质: material, 订单类型: '样品' } })
    const current = buildCollaborationContractSnapshot({ row, imageColumns })
    assert.equal(current.合同类型, category)
    assert.deepEqual(current.订单类型, { 状态: '有值', 值: '样品' })
    assert.deepEqual(current.图片栏状态, imageColumns)
    assert.equal(buildCollaborationContractSnapshot({ row }).订单类型.状态, skip ? '不提供' : '有值')
  }
  const absent = buildCollaborationContractSnapshot({ row: baseRow({ fields: {} }), imageColumns })
  const cleared = buildCollaborationContractSnapshot({ row: baseRow({ fields: { 订单类型: '' } }), imageColumns, previousOrderType: { 状态: '有值', 值: '大货' } })
  assert.deepEqual(absent.订单类型, { 状态: '未填写' })
  assert.deepEqual(cleared.订单类型, { 状态: '已清空' })
})

test('local and historical collaboration images follow their own source columns and keep explicit clears', () => {
  const product = [{ asset_id: 'product' }]
  const cad = [{ asset_id: 'cad' }]
  const final = [{ asset_id: 'final' }]
  const production = { productImages: product, cadImages: cad, finalConfirmationImages: final }
  const local = baseRow()
  assert.equal(collaborationImageSources(production, local).最终确认图片.refs[0]?.assetId, 'final')
  for (const flag of [{ designSourceSync: true }, { finalConfirmationFromCad: true }]) {
    assert.equal(collaborationImageSources({ ...production, ...flag }, local).最终确认图片.refs[0]?.assetId, 'cad')
  }
  assert.deepEqual(collaborationImageSources({ ...production, productImages: [], fields: { 产品图: product } }, local).产品图.refs, [])
  assert.deepEqual(collaborationImageSources({ ...production, finalConfirmationImages: [] }, local).最终确认图片.refs, [])
  const fields = { 产品图: [{ file_token: 'contract-product' }], CAD图: [{ file_token: 'contract-cad' }] }
  const remote = baseRow({ production_source_origin: null, feishu_record_id: 'rec-contract', source_table_id: 'table-contract', fields })
  for (const contract of [remote, baseRow({ ...remote, production_source_origin: 'local_production_order', legacy_labor_id: 'old-labor' })]) {
    const sources = collaborationImageSources(production, contract)
    assert.equal(sources.产品图.refs[0]?.fileToken, 'contract-product')
    assert.equal(sources.最终确认图片.refs[0]?.fileToken, 'contract-cad')
    assert.equal(sources.最终确认图片.refs[0]?.source?.fieldName, 'CAD图')
  }
  const emptyCad = collaborationImageSources(production, { ...remote, fields: { ...fields, CAD图: [] } }).最终确认图片
  assert.deepEqual(emptyCad, { value: [], refs: [] })
  const missingCad = collaborationImageSources(production, { ...remote, fields: { 产品图: fields.产品图 } }).最终确认图片
  assert.deepEqual(missingCad, { value: undefined, refs: [] })
  const localWithSharedFile = baseRow({ feishu_record_id: 'rec-contract', fields: { 产品图: [
    { file_token: 'shared', extra: 'product-context' }, { file_token: 'different', extra: 'unrelated-context' },
  ] } })
  const localRefs = collaborationImageSources({ productImages: [{ file_token: 'shared' }, { file_token: 'local-only' }] }, localWithSharedFile).产品图.refs
  assert.equal(localRefs[0]?.extra, 'product-context')
  assert.equal(localRefs[1]?.fileToken, 'local-only')
  assert.equal(localRefs[1]?.extra, undefined)
})

test('BMP becomes stable PNG, absent approvals withhold bytes, and only exact reviewed bytes enter history', async () => {
  const source = bmpImage()
  const original = Buffer.from(source)
  const first = await prepareCollaborationImage(source)
  const second = await prepareCollaborationImage(source)
  assert.deepEqual(first.content, second.content)
  assert.deepEqual(source, original)
  assert.equal(first.type, 'image/png')
  assert.equal(first.content.subarray(1, 4).toString(), 'PNG')
  await assert.rejects(prepareCollaborationImage(Buffer.from('not an image')))
  const persisted: unknown[][] = []
  const client = { query: async (sql: string, values: unknown[]) => {
    if (sql.startsWith('INSERT')) persisted.push(values)
    return { rows: [] }
  } } as unknown as PoolClient
  const config = loadConfig({ NODE_ENV: 'test' })
  const input = { contractId: baseRow().id, supplierCode: 'SUP-00001', scope: '正式业务' as const, contract: baseRow(), production: {
    designSourceSync: true, cadImages: [{ asset_id: 'cad-one' }, { asset_id: 'cad-one' }], productImages: [{ asset_id: 'product-one' }],
  }, otherRefs: [] }
  const load = async () => ({ buffer: source, contentType: 'image/bmp' })
  const pending = await versionCollaborationImages(client, config, input, load)
  assert.deepEqual(pending.imageColumns, { 产品图: '待补', 最终确认图片: '待补' })
  assert.equal(persisted.length, 0)
  const { sha256Hex } = await import('./supplier-collaboration-outbox.js')
  const approved = await versionCollaborationImages(client, config, { ...input, actorId: 'reviewer', approvals: [
    { attachmentId: sha256Hex('最终确认\0cad-one'), sourceDigest: sha256Hex(source) },
  ] }, load)
  assert.deepEqual(approved.imageColumns, { 产品图: '待补', 最终确认图片: '有值' })
  assert.equal(approved.attachments.length, 1)
  assert.equal(approved.attachments[0]?.分类, '最终确认')
  assert.equal(approved.attachments[0]?.内容摘要, sha256Hex(first.content))
  assert.equal(persisted.length, 1)
  assert.deepEqual(persisted[0]?.[7], first.content)
  await assert.rejects(versionCollaborationImages(client, config, { ...input, actorId: 'reviewer', approvals: [
    { attachmentId: sha256Hex('最终确认\0cad-one'), sourceDigest: sha256Hex('changed') },
  ] }, load), /approval_changed/)
})

test('explicit pending image policy neither reads nor stores source images', async () => {
  let reads = 0
  let writes = 0
  const client = { query: async (sql: string) => {
    if (sql.startsWith('INSERT')) writes += 1
    return { rows: [] }
  } } as unknown as PoolClient
  const result = await versionCollaborationImages(client, loadConfig({ NODE_ENV: 'test' }), {
    contractId: baseRow().id,
    supplierCode: 'SUP-00001',
    scope: '正式业务',
    contract: baseRow(),
    production: { productImages: [{ asset_id: 'product' }], cadImages: [{ asset_id: 'cad' }] },
    otherRefs: [{ ref: { assetId: 'extra' } as never, category: 'LOGO' }],
    forcePending: true,
  }, async () => {
    reads += 1
    return { buffer: bmpImage(), contentType: 'image/bmp' }
  })

  assert.deepEqual(result, {
    attachments: [],
    imageColumns: { 产品图: '待补', 最终确认图片: '待补' },
    attachmentsComplete: false,
  })
  assert.equal(reads, 0)
  assert.equal(writes, 0)
})

test('supplier totals include the sample fee once and remain blank without a quantity', () => {
  const sample = baseRow({ fields: { 材质: 'S925', 订单类型: '样品', 下单数量: '1' }, final_price: '0', final_plate_fee: '0', sample_fee: '40' })
  assert.deepEqual(buildCollaborationContractSnapshot({ row: sample }).合计, { 状态: '有值', 值: '40.00' })
  const cleared = baseRow({ fields: { 材质: 'S925', 下单数量: '' }, sample_fee: '40' })
  assert.deepEqual(buildCollaborationContractSnapshot({ row: cleared }).合计, { 状态: '未填写' })
})

test('builds all 4 contract snapshots with template-specific fields and zero-padded dates', () => {
  const issuedAt = new Date('2026-11-20T02:00:00.000Z')
  const followerNames = new Map([['u1', '张跟单']])

  // 1. 供应商合同-银
  const silver = buildCollaborationContractSnapshot({
    row: baseRow({ fields: { SKU: 'S925-R001', 材质: 'S925银', 款式: '戒指', 下单数量: '100', 订单类型: '大货', 生产要求: '我们提供银胚', 倒模重量: '2.10', 半成品重量: '0.40', 跟单员: 'u1' } }),
    related: { detail_rows: [{ groupKey: '石头明细', fieldValues: { 石头重量: '0.25', 数量: '2' } }] } as never,
    followerNames,
    firstIssuedAt: issuedAt,
  })
  assert.equal(silver.合同类型, '供应商合同-银')
  assert.equal(silver.供应商永久编号, 'SUP-00001')
  assert.deepEqual(silver.单个银重, { 状态: '有值', 值: '2.50' })
  assert.deepEqual(silver.总银重, { 状态: '有值', 值: '250.00' })
  assert.deepEqual(silver.石头重量, { 状态: '有值', 值: '0.50' })
  assert.deepEqual(silver.银价, { 状态: '不提供' })
  assert.deepEqual(silver.金重, { 状态: '不提供' })
  assert.deepEqual(silver.合计, { 状态: '有值', 值: '1300.00' })
  assert.deepEqual(silver.来源最晚交期, { 状态: '有值', 值: '2026-12-15' })
  assert.deepEqual(silver.供应商备注, { 状态: '有值', 值: '不消耗银库存' })

  // 2. 供应商合同-非银
  const nonSilver = buildCollaborationContractSnapshot({
    row: baseRow({ supplier_name: '佳思不锈钢', sample_fee: '35.50', fields: { SKU: 'SS-001', 材质: '18K金', 款式: '耳钉', 下单数量: '50', 订单类型: '样品', 生产要求: '抛光' } }),
    firstIssuedAt: issuedAt,
  })
  assert.equal(nonSilver.合同类型, '供应商合同-非银')
  assert.deepEqual(nonSilver.合计, { 状态: '有值', 值: '710.50' })
  assert.deepEqual(nonSilver.单个银重, { 状态: '不提供' })
  assert.deepEqual(nonSilver.总银重, { 状态: '不提供' })
  assert.deepEqual(nonSilver.来源最晚交期, { 状态: '有值', 值: '2026-11-30' })

  // 3. 易发配件 (skip_labor_confirmation=true + 易发配件)
  const accessory = buildCollaborationContractSnapshot({
    row: baseRow({ skip_labor_confirmation: true, supplier_name: '易发配件厂', fields: { SKU: 'YF-001', 材质: '18K金', 下单数量: '200', 生产要求: '按配件图' } }),
    related: { calculation_inputs: { inputs: { fields: { 银价: '7.5' } } } } as never,
    firstIssuedAt: issuedAt,
  })
  assert.equal(accessory.合同类型, '易发配件')
  assert.deepEqual(accessory.银价, { 状态: '有值', 值: '7.5' })
  assert.deepEqual(accessory.订单类型, { 状态: '不提供' })
  assert.deepEqual(accessory.版费, { 状态: '不提供' })
  assert.deepEqual(accessory.合计, { 状态: '不提供' })
  assert.deepEqual(accessory.来源最晚交期, { 状态: '未填写' })

  // 4. 金货 (skip_labor_confirmation=true + non-Yifa + K gold)
  const gold = buildCollaborationContractSnapshot({
    row: baseRow({ skip_labor_confirmation: true, supplier_name: '金饰厂', fields: { SKU: 'K18-001', 材质: '18K', 下单数量: '10', 生产要求: '足金标准', 倒模重量: '3.0' } }),
    related: { final_amount: '2500', calculation_inputs: { inputs: { fields: { 半成品重量: '0.5', 足金金价: '580', 损耗: '1.08', 补口费: '15' } }, breakdown: { 补口费: '20' }, result: '2600' } } as never,
    firstIssuedAt: issuedAt,
  })
  assert.equal(gold.合同类型, '金货')
  assert.deepEqual(gold.金重, { 状态: '有值', 值: '3.50' })
  assert.deepEqual(gold.总金重, { 状态: '有值', 值: '35.00' })
  assert.deepEqual(gold.成色, { 状态: '有值', 值: '18K' })
  assert.deepEqual(gold.金价, { 状态: '有值', 值: '580' })
  assert.deepEqual(gold.补口费, { 状态: '有值', 值: '20' })
  assert.deepEqual(gold.单款总价, { 状态: '有值', 值: '2600.00' })
  assert.deepEqual(gold.合计, { 状态: '不提供' })
  assert.deepEqual(gold.跟单员, { 状态: '不提供' })

  assert.match(collaborationDigest(silver), /^[a-f0-9]{64}$/)
})

test('HMAC signature helper matches verification contract', () => {
  const cfg = { env: '开发' as const, keyId: 'k1', secret: 'secret-value' }
  const timestamp = String(Math.floor(Date.now() / 1000))
  const headers = signCollaborationRequest({
    ...cfg,
    method: 'GET',
    path: '/api/integrations/supplier-collaboration/contracts/c-1',
    timestamp,
    eventId: 'c-1',
    body: '',
  })
  assert.equal(
    verifyCollaborationSignature(
      { headers, method: 'GET', url: '/api/integrations/supplier-collaboration/contracts/c-1' },
      cfg,
      'c-1',
    ),
    true,
  )
  assert.equal(
    verifyCollaborationSignature(
      { headers, method: 'GET', url: '/api/integrations/supplier-collaboration/contracts/c-2' },
      cfg,
      'c-1',
    ),
    false,
  )
})

test('loadCollaborationConfig, attachment collection, and 接口003/004 signature/scope guards', async () => {
  const unconfigured = loadConfig({ NODE_ENV: 'test', DATABASE_URL: 'postgres://localhost/test' })
  assert.equal(loadCollaborationConfig(unconfigured), undefined)

  const configured = loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: 'postgres://localhost/test',
    SUPPLIER_COLLABORATION_ENV: '开发',
    SUPPLIER_COLLABORATION_KEY_ID: 'k1',
    SUPPLIER_COLLABORATION_SECRET: '0123456789abcdef',
    SUPPLIER_COLLABORATION_DATA_SCOPE: '正式业务',
  })
  const collab = loadCollaborationConfig(configured)!
  assert.equal(collab.env, '开发')
  assert.equal(collab.dataScope, '正式业务')

  const row = baseRow({
    fields: {
      SKU: 'S925-R001',
      材质: 'S925银',
      CAD图: [{ file_token: 'tok-cad-1', name: 'cad.png' }],
    },
  })
  const refs = collectCollaborationAttachmentRefs(row, null, [{ fileToken: 'tok-note-1', name: 'note.png' }])
  assert.deepEqual(
    refs.map((r) => ({ id: r.attachmentId, category: r.category })),
    [
      { id: 'tok-cad-1', category: 'CAD' },
      { id: 'tok-note-1', category: '供应商备注' },
    ],
  )

  const app = Fastify()
  const fakePool = {
    query: async (sql: string) => {
      if (sql.includes('FROM supplier_contracts') || sql.includes('supplier_code')) {
        return { rows: [{ ...row, test_record_owner_union_id: 'on_tester' }] }
      }
      return { rows: [] }
    },
  } as never
  await registerSupplierCollaborationRoutes(app, configured, fakePool, collab)

  const badSig = await app.inject({
    method: 'GET',
    url: `/api/integrations/supplier-collaboration/contracts/${row.id}`,
  })
  assert.equal(badSig.statusCode, 401)

  const timestamp = String(Math.floor(Date.now() / 1000))
  const contractPath = `/api/integrations/supplier-collaboration/contracts/${row.id}`
  const goodHeaders = signCollaborationRequest({
    ...collab,
    method: 'GET',
    path: contractPath,
    timestamp,
    eventId: row.id,
    body: '',
  })
  const scopeMismatch = await app.inject({
    method: 'GET',
    url: contractPath,
    headers: goodHeaders,
  })
  assert.equal(scopeMismatch.statusCode, 403)

  const missingAttachments = await resolveCollaborationAttachments(
    fakePool,
    configured,
    row.id,
    refs,
  )
  assert.equal(missingAttachments.attachmentsComplete, false)
  assert.deepEqual(missingAttachments.attachments, [])

  await app.close()
})

test('all 4 AIBJ snapshots and HMAC payloads strictly pass SRM eventSchema and digest validation', async () => {
  const { pathToFileURL } = await import('node:url')
  const srmIntegration = await import(pathToFileURL('d:/供应商管理/server/integration.ts').href) as {
    eventSchema: { parse: (v: unknown) => { 合同快照: unknown } }
    digest: (v: unknown) => string
  }
  const issuedAt = new Date('2026-11-20T02:00:00.000Z')
  const followerNames = new Map([['u1', '张跟单']])
  const cases = [
    buildCollaborationContractSnapshot({
      row: baseRow({ fields: { SKU: 'S925-R001', 材质: 'S925银', 款式: '戒指', 下单数量: '100', 订单类型: '大货', 生产要求: '我们提供银胚', 倒模重量: '2.10', 半成品重量: '0.40', 跟单员: 'u1' } }),
      followerNames,
      firstIssuedAt: issuedAt,
    }),
    buildCollaborationContractSnapshot({
      row: baseRow({ supplier_name: '佳思不锈钢', fields: { SKU: 'SS-001', 材质: '18K金', 款式: '耳钉', 下单数量: '50', 订单类型: '样品', 生产要求: '抛光' } }),
      firstIssuedAt: issuedAt,
    }),
    buildCollaborationContractSnapshot({
      row: baseRow({ skip_labor_confirmation: true, supplier_name: '易发配件厂', fields: { SKU: 'YF-001', 材质: '18K金', 下单数量: '200', 生产要求: '按配件图' } }),
      related: { calculation_inputs: { inputs: { fields: { 银价: '7.5' } } } } as never,
      firstIssuedAt: issuedAt,
    }),
    buildCollaborationContractSnapshot({
      row: baseRow({ skip_labor_confirmation: true, supplier_name: '金饰厂', fields: { SKU: 'K18-001', 材质: '18K', 下单数量: '10', 生产要求: '足金标准', 倒模重量: '3.0' } }),
      related: { final_amount: '2500', calculation_inputs: { inputs: { fields: { 半成品重量: '0.5', 足金金价: '580', 损耗: '1.08', 补口费: '15' } }, breakdown: { 补口费: '20' }, result: '2600' } } as never,
      firstIssuedAt: issuedAt,
    }),
  ]
  for (let i = 0; i < cases.length; i++) {
    const snap = cases[i]!
    const event = {
      协议版本: 1 as const,
      事件编号: `cross-test-${i + 1}`,
      事件类型: '首次下发' as const,
      来源系统: 'AIBJ' as const,
      运行环境: '开发' as const,
      数据范围: '隔离测试' as const,
      合同永久编号: snap.合同永久编号,
      同步序号: i + 1,
      事件发生时间: issuedAt.toISOString(),
      内容摘要: collaborationDigest(snap),
      合同快照: snap,
    }
    const parsed = srmIntegration.eventSchema.parse(event)
    assert.equal(srmIntegration.digest(parsed.合同快照), event.内容摘要)
  }
})

test('dispatchSupplierCollaborationOutbox passes timeout and redirect guard and rejects blank recovered receipt', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const fakePool = {
    query: async (sql: string, params?: unknown[]) => {
      queries.push({ sql, params })
      if (sql.includes('WITH claimed AS')) {
        return {
          rows: [{
            id: 'outbox-1',
            event_id: 'evt-1',
            attempts: 0,
            payload: { 协议版本: 1, 事件编号: 'evt-1', 运行环境: '开发' },
          }],
        }
      }
      return { rows: [], rowCount: 1 }
    },
  } as never
  const calls: Array<{ url: string; init?: RequestInit }> = []
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = String(input)
    calls.push({ url, init })
    if (url.includes('/contract-events')) {
      return new Response('temporary_503', { status: 503 })
    }
    return new Response(JSON.stringify({ 接收凭证: '' }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const result = await dispatchSupplierCollaborationOutbox(
    fakePool,
    { env: '开发', keyId: 'k1', secret: '0123456789abcdef', targetBaseUrl: 'http://127.0.0.1:4318', dataScope: '隔离测试' },
    fakeFetch,
  )
  assert.deepEqual(result, { processed: 1, sent: 0, failed: 1 })
  assert.equal(calls.length, 2)
  assert.equal(calls[0]?.init?.redirect, 'error')
  assert.ok(calls[0]?.init?.signal instanceof AbortSignal)
  assert.equal(calls[1]?.init?.redirect, 'error')
  assert.ok(calls[1]?.init?.signal instanceof AbortSignal)
  const update = queries.find(q => q.sql.includes('UPDATE supplier_collaboration_outbox') && !q.sql.includes('WITH claimed'))
  assert.match(update?.sql ?? '', /AND status IN \('pending', 'failed'\)/)
  assert.equal(update?.params?.[1], 'failed')
})
