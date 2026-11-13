import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { syncNewQuoteFromFeishu } from './new-quote-sync.js'
import { laborImages, displayProductionOrderType, payloadFieldText } from './new-quote-fields.js'
import { linkedProductionRecordId } from './new-quote-create.js'
import { personUnionId } from './quote-store-records.js'

const config = loadConfig({ NODE_ENV: 'test', FEISHU_APP_ID: 'labor-read-test', FEISHU_APP_SECRET: 'secret',
  FEISHU_LABOR_CONTRACT_BASE_TOKEN: 'labor-base', FEISHU_NEW_QUOTE_TABLE_ID: 'labor-table' })

function fixture(t: TestContext, data: unknown, existingFields: Record<string, unknown> = {}, pending = false) {
  const requests: Array<{ url: URL; init?: RequestInit }> = []
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  let released = false
  let locked = false
  t.mock.method(globalThis, 'fetch', async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(String(input))
    if (url.pathname.includes('/auth/')) return Response.json({ tenant_access_token: 'test-token' })
    requests.push({ url, init })
    assert.equal(locked, true, 'keep the shared inbound/outbound record lock while reading')
    if (!url.pathname.endsWith('/records/batch_get')) return Response.json({ code: 1254607, msg: 'Data not ready, please try again later' })
    return Response.json({ code: 0, data })
  })
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      queries.push({ sql, params })
      if (sql.includes('pg_advisory_unlock')) locked = false
      else if (sql.includes('pg_advisory_lock')) locked = true
      if (sql.includes('FROM production_quotes') && sql.includes('FOR UPDATE')) return { rows: [{
        id: 'local-quote', sync_status: pending ? 'pending' : 'synced', labor_status: '报价处理',
        contract_status: '未下发', supplier_name: '旧供应商', final_amount: '99',
        payload: { fields: existingFields },
      }], rowCount: 1 }
      return { rows: [], rowCount: 0 }
    },
    release() { released = true },
  }
  return { pool: { connect: async () => client } as unknown as Pool, queries, requests,
    released: () => released, locked: () => locked }
}

test('actual labor inbound uses batch read and materializes lookup text, people, attachments, numbers and links', async (t) => {
  const typed = (type: number, value: unknown[]) => ({ type, value })
  const person = [{ id: 'on-quoter', name: '报价员甲' }]
  const images = [{ file_token: 'image-token', name: '产品.png', type: 'image/png' }]
  const fields = { SKU: typed(1, [{ type: 'text', text: 'SKU-0' }]),
    供应商: typed(1, [{ type: 'text', text: '供应商甲' }]),
    生产要求: typed(1, [{ type: 'text', text: '第一行\n第二行' }]),
    生产单记录ID: typed(1, [{ type: 'text', text: 'recProduction' }]),
    关联生产单: { link_record_ids: ['recProduction'] },
    业务员: typed(11, person), 报价员: typed(11, person), 采购员: typed(11, [{ id: 'on-purchaser' }]),
    产品图: typed(17, images), 数量: typed(2, [0]), 销售价格: typed(2, [0]),
    订单类型: typed(4, ['样品']), 预计到仓库时间: typed(5, [1794283200000]),
    确认工费状态: '报价处理', 工费: 0, 给供应商的版费: 0, 修改供应商: '',
  }
  const f = fixture(t, { records: [{ record_id: 'recLabor', fields }] })
  await syncNewQuoteFromFeishu(f.pool, config, 'recLabor')
  const insert = f.queries.find(q => q.sql.includes('INSERT INTO production_quotes'))!
  const saved = (insert.params![15] as { fields: Record<string, unknown> }).fields
  assert.equal(payloadFieldText(saved.SKU), 'SKU-0')
  assert.equal(payloadFieldText(saved.生产要求), '第一行\n第二行')
  assert.equal(personUnionId(saved.业务员), 'on-quoter')
  assert.equal(insert.params![11], 'on-quoter')
  assert.equal(insert.params![12], 'on-purchaser')
  assert.equal(insert.params![13], '供应商甲')
  assert.equal(insert.params![14], 0)
  assert.equal(linkedProductionRecordId(saved), 'recProduction')
  assert.equal(displayProductionOrderType(saved.订单类型), '样品')
  assert.deepEqual(saved.数量, [0])
  assert.deepEqual(saved.预计到仓库时间, [1794283200000])
  assert.equal(laborImages('recLabor', saved.产品图, '产品图')[0]?.fileToken, 'image-token')
  assert.equal(saved.修改供应商, '')
  assert.equal(f.requests.length, 1)
  assert.equal(f.requests[0]!.url.searchParams.get('user_id_type'), 'union_id')
  assert.equal(f.requests[0]!.init?.method, 'POST')
  assert.deepEqual(JSON.parse(String(f.requests[0]!.init?.body)), { record_ids: ['recLabor'], user_id_type: 'union_id', automatic_fields: true })
  assert.equal(f.released(), true)
  assert.equal(f.locked(), false)
})

for (const pending of [false, true]) test(`omitted empty cells keep existing local ownership rules, pending=${pending}`, async (t) => {
  const f = fixture(t, { records: [{ record_id: 'recLabor', fields: { 确认工费状态: '报价处理', 工费: 0 } }] },
    { 工费: 42, 修改供应商: '本地供应商', 银价: 0, 生产要求: '旧要求', 包装图: [], 合同模块进入时间: 0 }, pending)
  await syncNewQuoteFromFeishu(f.pool, config, 'recLabor')
  const insert = f.queries.find(q => q.sql.includes('INSERT INTO production_quotes'))!
  const saved = (insert.params![15] as { fields: Record<string, unknown> }).fields
  assert.equal(saved.工费, pending ? 42 : 0)
  assert.equal(saved.修改供应商, pending ? '本地供应商' : undefined)
  assert.equal(saved.生产要求, undefined)
  assert.equal(saved.银价, 0)
  assert.deepEqual(saved.包装图, [])
  assert.equal(saved.合同模块进入时间, 0)
})

for (const [name, data, error] of [
  ['empty records', { records: [] }, /feishu_base_record_invalid/],
  ['wrong record', { records: [{ record_id: 'recOther', fields: {} }] }, /feishu_base_record_invalid/],
  ['missing fields', { records: [{ record_id: 'recLabor' }] }, /feishu_base_record_invalid/],
  ['malformed fields', { records: [{ record_id: 'recLabor', fields: [] }] }, /feishu_base_record_invalid/],
  ['multiple records', { records: [{ record_id: 'recLabor', fields: {} }, { record_id: 'recOther', fields: {} }] }, /feishu_base_record_invalid/],
  ['forbidden', { records: [], forbidden_record_ids: ['recLabor'] }, /feishu_base_record_forbidden/],
  ['absent', { records: [], absent_record_ids: ['recLabor'] }, /feishu_base_record_not_found/],
  ['conflicting permission', { records: [{ record_id: 'recLabor', fields: {} }], forbidden_record_ids: ['recLabor'] }, /feishu_base_record_forbidden/],
  ['malformed lookup', { records: [{ record_id: 'recLabor', fields: { 报价员: { type: 11, value: 'bad' } } }] }, /feishu_base_record_invalid/],
  ['missing lookup value', { records: [{ record_id: 'recLabor', fields: { 报价员: { type: 11 } } }] }, /feishu_base_record_invalid/],
  ['oversized lookup', { records: [{ record_id: 'recLabor', fields: { 生产要求: { type: 1, value: Array.from({ length: 401 }, () => ({ type: 'text', text: '段' })) } } }] }, /feishu_base_record_invalid/],
] as const) test(`invalid labor read ${name} cannot reach a business write, unlocks and permits retry`, async (t) => {
  const f = fixture(t, data)
  await assert.rejects(syncNewQuoteFromFeishu(f.pool, config, 'recLabor'), error)
  assert.equal(f.queries.some(q => /^(BEGIN|INSERT|UPDATE)/.test(q.sql)), false)
  assert.equal(f.released(), true)
  assert.equal(f.locked(), false)
  assert.equal(f.requests.length, 1, 'no fallback to the legacy read')
})

test('a failed labor read can retry successfully without leaving a lock or losing zero and clear values', async (t) => {
  const data: { records: Array<{ record_id: string; fields: Record<string, unknown> }> } = { records: [] }
  const f = fixture(t, data, { 修改供应商: '旧供应商' })
  await assert.rejects(syncNewQuoteFromFeishu(f.pool, config, 'recLabor'), /feishu_base_record_invalid/)
  assert.equal(f.locked(), false)
  data.records.push({ record_id: 'recLabor', fields: {
    工费: { type: 2, value: [0] }, 修改供应商: '', 业务备注: '0',
    关联生产单: { link_record_ids: [] }, 供应商: { type: 1, value: [] },
    报价员: { type: 11, value: [{ id: 'ou_not_an_identity' }] },
    产品图: { type: 17, value: null },
  } })
  await syncNewQuoteFromFeishu(f.pool, config, 'recLabor')
  const insert = f.queries.find(q => q.sql.includes('INSERT INTO production_quotes'))!
  const saved = (insert.params![15] as { fields: Record<string, unknown> }).fields
  assert.equal(insert.params![14], 0)
  assert.equal(insert.params![11], null)
  assert.equal(saved.修改供应商, '')
  assert.equal(saved.业务备注, '0')
  assert.equal(saved.产品图, null)
  assert.equal(f.locked(), false)
})

test('deleted labor events do not read the remote record', async (t) => {
  const f = fixture(t, {})
  await syncNewQuoteFromFeishu(f.pool, config, 'recLabor', undefined, 'deleted')
  assert.equal(f.requests.length, 0)
  const insert = f.queries.find(q => q.sql.includes('INSERT INTO production_quotes'))!
  assert.ok(insert.params![18] instanceof Date)
})
