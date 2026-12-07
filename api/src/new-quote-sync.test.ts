import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { syncNewQuoteFromFeishu } from './new-quote-sync.js'

for (const scenario of [
  { name: 'first approved import', previous: undefined, next: '审核通过', refresh: true },
  { name: 'approval after return', previous: '老板审核', next: '审核通过', refresh: true },
  { name: 'duplicate approved echo', previous: '审核通过', next: '审核通过', refresh: false },
  { name: 'deleted record restored', previous: '审核通过', next: '审核通过', refresh: true, restored: true },
  { name: 'review update', previous: '老板审核', next: '老板审核', refresh: false },
  { name: 'withdrawn contract first becomes visible', previous: '老板审核', next: '老板审核', nextContract: '已撤回', refresh: true },
  { name: 'withdrawn contract stays visible during labor revision', previous: '报价处理', next: '报价处理', nextContract: '已撤回', refresh: true },
  { name: 'approval withdrawal remains visible', previous: '审核通过', next: '老板审核', nextContract: '已撤回', refresh: false },
]) test('contract entry time on inbound: ' + scenario.name, async (t) => {
  const oldTime = Date.parse('2026-10-20T01:00:00Z')
  t.mock.method(globalThis, 'fetch', async (input: Parameters<typeof fetch>[0]) => {
    if (String(input).includes('/auth/v3/tenant_access_token/internal')) {
      return new Response(JSON.stringify({ tenant_access_token: 'test-tenant' }))
    }
    assert.equal(new URL(String(input)).searchParams.get('user_id_type'), 'union_id')
    assert.match(String(input), /\/records\/batch_get\?/)
    return new Response(JSON.stringify({ code: 0, data: { records: [{ record_id: 'recEntry', fields: { 确认工费状态: scenario.next, 合同状态: scenario.nextContract ?? '未下发' } }] } }))
  })
  let storedFields: Record<string, unknown> | undefined
  const client = { query: async (sql: string, params?: unknown[]) => {
    if (sql.includes('FROM production_quotes') && sql.includes('FOR UPDATE')) {
      const rows = scenario.previous ? [{ id: 'quote-entry', source_revision: null, sync_status: 'synced',
        labor_status: scenario.previous, contract_status: '未下发',
        deleted_at: scenario.restored ? new Date('2026-10-29T01:00:00Z') : null,
        payload: { fields: { 合同模块进入时间: oldTime } } }] : []
      return { rows, rowCount: rows.length }
    }
    if (sql.includes('INSERT INTO production_quotes')) storedFields = (params?.[15] as { fields: Record<string, unknown> }).fields
    return { rows: [], rowCount: 0 }
  }, release() {} }
  await syncNewQuoteFromFeishu({ connect: async () => client } as unknown as Pool, loadConfig({
    NODE_ENV: 'test', FEISHU_APP_ID: 'test-entry-app', FEISHU_APP_SECRET: 'test-entry-secret',
    FEISHU_LABOR_CONTRACT_BASE_TOKEN: 'test-entry-base', FEISHU_NEW_QUOTE_TABLE_ID: 'test-entry-table',
  }), 'recEntry')
  assert.ok(storedFields)
  if (scenario.refresh) assert.ok(Math.abs(Number(storedFields.合同模块进入时间) - Date.now()) < 5_000)
  else assert.equal(storedFields.合同模块进入时间, oldTime)
})

test('inbound new-quote sync preserves pending local writes and increase-labor copies', () => {
  const source = fs.readFileSync(new URL('./new-quote-sync.ts', import.meta.url), 'utf8')
  assert.match(source, /mergeInboundNewQuotePayload/)
  assert.match(source, /pickInboundColumn/)
  assert.match(source, /isFollowerLaborResubmit/)
  assert.match(source, /inboundPending = localPending && !followerResubmit/)
  assert.match(source, /inboundValue: contractStatus[\s\S]*\?\? '未下发'/)
  assert.match(source, /source_production_quote_id/)
  assert.match(source, /nextSyncStatus = inboundPending \? 'pending' : 'synced'/)
  assert.match(source, /laborExisting\.rows\[0]\?\.sync_status === 'pending'/)
  assert.match(source, /!followerResubmit && laborExisting\.rows\[0]\?\.sync_status === 'pending'/)
  assert.match(source, /contractExisting\.rows\[0]\?\.sync_status === 'pending'/)
  assert.match(source, /linkedProductionRecordId/)
  assert.match(source, /newQuoteFormulaFieldsPending/)
  assert.match(source, /reason: 'formula_refresh'/)
  assert.match(source, /NEW_QUOTE_FORMULA_REFRESH_DELAY_MS/)
  assert.match(source, /enqueueJob/)
  assert.match(source, /insertDesignDevSupplierNote/)
  assert.match(source, /resolveSkipLaborInbound/)
  assert.match(source, /productionPayloadSkipsLabor/)
  assert.match(source, /skipLaborFeishuFields/)
  assert.match(source, /skipResolved\?\.writeBack/)
})

for (const delayedFormula of [false, true]) test(`bulk import copies sample once and keeps edits, delayedFormula=${delayedFormula}`, async (t) => {
  const incoming = { SKU: [{ text: 'BULK-1' }], 业务员: { users: [{ id: 'on-sales' }] },
    订单类型: ['opt8j6VRYm'], 材质: 'S925', 数量: [40], 下单数量: 40,
    供应商: '原供应商', 修改供应商: '原供应商', 报价员: [{ id: 'on-quoter' }],
    确认工费状态: '报价处理', 工费: 1 }
  t.mock.method(globalThis, 'fetch', async (input: Parameters<typeof fetch>[0]) => {
    if (String(input).includes('/auth/v3/tenant_access_token/internal')) return new Response(JSON.stringify({ tenant_access_token: 'test-tenant' }))
    assert.equal(new URL(String(input)).searchParams.get('user_id_type'), 'union_id')
    const fields = delayedFormula && !saved ? { ...incoming, SKU: [], 业务员: [], 订单类型: [], 材质: [], 关联生产单: ['recProduction'] } : incoming
    assert.match(String(input), /\/records\/batch_get\?/)
    return new Response(JSON.stringify({ code: 0, data: { records: [{ record_id: 'recBulk', fields }] } }))
  })
  let saved: Record<string, unknown> | undefined
  const calls: Array<{ sql: string; params?: unknown[] }> = []
  const client = { query: async (sql: string, params?: unknown[]) => {
    calls.push({ sql, params })
    if (sql.includes('FROM production_quotes') && sql.includes('FOR UPDATE')) return { rows: saved ? [saved] : [], rowCount: saved ? 1 : 0 }
    if (sql.includes('FOR SHARE OF pq, l')) return { rows: [{ id: 'sample-pq' }] }
    if (sql.includes('FROM production_orders')) return { rows: [{ sku: 'BULK-1', order_type: '大货', salesperson_union_id: 'on-sales', payload: { material: 'S925' } }] }
    if (sql.includes('FROM labor_fee_confirmations l')) return { rows: [{
      labor_id: 'sample', production_quote_id: 'sample-pq', approved_at: '2026-11-05T01:00:00Z',
      fields: { 工费: 12, 供应商: [{ text: '样品供应商' }], 款式: '样品款式', 数量: 1, 订单类型: ['样品'], 报价员: [{ id: 'on-other' }] },
      final_amount: '20.00', final_price: '12.00', final_plate_fee: '3.00', detail_rows: [{ id: 'sample-detail', unitPrice: '12' }],
    }] }
    if (sql.includes('INSERT INTO production_quotes')) saved = {
      id: params?.[0], source_revision: null, sync_status: 'synced', labor_status: params?.[7],
      contract_status: params?.[8], supplier_name: params?.[13], final_amount: params?.[14], payload: params?.[15],
    }
    if (sql.startsWith('UPDATE production_quotes SET payload')) saved = { ...saved, payload: params?.[1], supplier_name: params?.[2] }
    if (sql.startsWith('UPDATE production_quotes SET final_amount')) saved = { ...saved, final_amount: params?.[1] }
    if (sql.startsWith('SELECT id FROM labor_fee_confirmations')) return { rows: [{ id: 'bulk-labor' }] }
    return { rows: [], rowCount: 0 }
  }, release() {} }
  const pool = { connect: async () => client } as unknown as Pool
  const config = loadConfig({ NODE_ENV: 'test', FEISHU_APP_ID: 'bulk-test-app', FEISHU_APP_SECRET: 'test-secret',
    FEISHU_LABOR_CONTRACT_BASE_TOKEN: 'test-base', FEISHU_NEW_QUOTE_TABLE_ID: 'test-table' })
  await syncNewQuoteFromFeishu(pool, config, 'recBulk')
  const first = saved!.payload as { fields: Record<string, unknown>; source: Record<string, unknown> }
  assert.equal(first.fields.工费, 12)
  assert.deepEqual(first.fields.数量, [40])
  assert.equal(first.fields.下单数量, 40)
  assert.deepEqual(first.fields.订单类型, delayedFormula ? [] : ['opt8j6VRYm'])
  assert.deepEqual(first.fields.报价员, [{ id: 'on-quoter' }])
  assert.equal(saved!.supplier_name, '样品供应商')
  assert.equal(saved!.final_amount, 20)
  assert.ok(first.source.design_sample_match)
  assert.deepEqual(calls.find(call => call.sql.includes('FROM labor_fee_confirmations l'))?.params, ['BULK-1', 'on-sales'])
  const laborInsert = calls.find(call => call.sql.includes('INSERT INTO labor_fee_confirmations'))!
  assert.equal(laborInsert.params?.[4], '12.00')
  assert.equal(calls.find(call => call.sql.includes('SET final_plate_fee'))?.params?.[1], '3.00')
  assert.equal(JSON.parse(String(calls.find(call => call.sql.includes('INSERT INTO labor_detail_sets'))?.params?.[1]))[0].id, 'sample-detail')
  first.fields.工费 = 18
  first.fields.款式 = '人工编辑款式'
  first.fields.修改供应商 = '人工编辑供应商'
  saved!.supplier_name = '人工编辑供应商'
  saved!.final_amount = 26
  const beforeEcho = calls.length
  await syncNewQuoteFromFeishu(pool, config, 'recBulk')
  const second = saved!.payload as typeof first
  assert.equal(second.fields.工费, 18)
  assert.equal(second.fields.款式, '人工编辑款式')
  assert.equal(second.fields.修改供应商, '人工编辑供应商')
  assert.equal(saved!.supplier_name, '人工编辑供应商')
  assert.equal(saved!.final_amount, 26)
  assert.deepEqual(second.source.design_sample_match, first.source.design_sample_match)
  assert.deepEqual(second.fields.订单类型, ['opt8j6VRYm'])
  assert.equal(calls.slice(beforeEcho).some(call => call.sql.includes('FROM labor_fee_confirmations l') || call.sql.includes('INSERT INTO labor_detail_sets') || call.sql.includes('SET final_plate_fee')), false)
})
