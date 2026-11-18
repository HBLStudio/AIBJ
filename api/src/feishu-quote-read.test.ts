import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { getQuoteRecord, getQuoteRecognition } from './feishu-base.js'
import { syncQuoteFromFeishu } from './quote-store-inbound-sync.js'
import type { Pool } from 'pg'

const config = loadConfig({ NODE_ENV: 'test', FEISHU_APP_ID: 'id', FEISHU_APP_SECRET: 'secret', FEISHU_QUOTE_BASE_TOKEN: 'base', FEISHU_QUOTE_TABLE_ID: 'table' })

async function withResponse(data: unknown, run: (calls: Array<{ url: string; init?: RequestInit }>) => Promise<void>) {
  const original = globalThis.fetch
  const calls: Array<{ url: string; init?: RequestInit }> = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.includes('/auth/')) return Response.json({ tenant_access_token: 'token' })
    calls.push({ url, init })
    if (!url.includes('/records/batch_get')) return Response.json({ code: 1254607, msg: 'Data not ready, please try again later' })
    return Response.json({ code: 0, data })
  }) as typeof fetch
  try { await run(calls) } finally { globalThis.fetch = original }
}

test('quote reads avoid the failing legacy endpoint and preserve business values from the current API', async () => {
  const people = [{ id: 'on_person', name: '业务员' }]
  const images = [{ file_token: 'image-token', name: '款式.png' }]
  await withResponse({ records: [{ record_id: 'rec-1', fields: {
    产品描述: [{ type: 'text', text: '第一段' }, { type: 'text', text: '\n第二段' }],
    识别结果: [{ type: 'text', text: '{"规格":' }, { type: 'text', text: '"1"}' }],
    耗时: { type: 2, value: [0] }, 本地版本: 2, 触发识别: false,
    业务员: people, 产品图片: images, 识别开始时间: 1794283200000,
  } }] }, async (calls) => {
    const record = await getQuoteRecord(config, 'rec-1')
    assert.deepEqual(record.fields, { 产品描述: '第一段\n第二段', 识别结果: '{"规格":"1"}', 耗时: 0, 本地版本: 2, 触发识别: false, 业务员: people, 产品图片: images, 识别开始时间: 1794283200000 })
    assert.equal(calls.length, 1)
    assert.match(calls[0]!.url, /records\/batch_get\?user_id_type=union_id$/)
    assert.equal(calls[0]!.init?.method, 'POST')
    assert.deepEqual(JSON.parse(String(calls[0]!.init?.body)), { record_ids: ['rec-1'], user_id_type: 'union_id', automatic_fields: true })
  })
})

test('recognition reads retain text, status and dates after the API change', async () => {
  await withResponse({ records: [{ record_id: 'rec-1', fields: { 识别状态: '识别成功', 识别结果: [{ type: 'text', text: '{"a":' }, { type: 'text', text: '1}' }], 识别开始时间: 1794283200000, 识别完成时间: 1794283201000 } }] }, async () => {
    const result = await getQuoteRecognition(config, 'rec-1')
    assert.equal(result.result, '{"a":1}')
    assert.equal(result.status, '识别成功')
  })
})

test('empty source cells and explicit zero values are not replaced by invented values', async () => {
  await withResponse({ records: [{ record_id: 'rec-1', fields: { 产品描述: [], 旧系统ID: null, 倒模重量: 0, 触发识别: false } }] }, async () => {
    assert.deepEqual((await getQuoteRecord(config, 'rec-1')).fields, { 产品描述: [], 旧系统ID: null, 倒模重量: 0, 触发识别: false })
  })
})

test('missing records fail before opening a business write transaction', async () => {
  const calls: string[] = []
  const pool = { connect: async () => ({
    query: async (sql: string) => { calls.push(sql); return { rows: [] } }, release() {},
  }) } as unknown as Pool
  await withResponse({ records: [] }, async () => {
    await assert.rejects(syncQuoteFromFeishu(pool, config, 'rec-1'), /feishu_base_record_invalid/)
    assert.ok(calls.some(sql => sql.includes('pg_advisory_lock')))
    assert.ok(!calls.includes('BEGIN'))
    assert.ok(!calls.some(sql => /^(INSERT|UPDATE|DELETE)/.test(sql)))
  })
})

test('oversized segmented text is rejected before normalization can bypass record limits', async () => {
  await withResponse({ records: [{ record_id: 'rec-1', fields: { 产品描述: Array.from({ length: 401 }, () => ({ type: 'text', text: '片段' })) } }] }, async () => {
    await assert.rejects(getQuoteRecord(config, 'rec-1'), /feishu_base_record_invalid/)
  })
})

test('joining text segments cannot bypass the maximum saved field length', async () => {
  await withResponse({ records: [{ record_id: 'rec-1', fields: { 产品描述: [{ type: 'text', text: 'x'.repeat(200_000) }, { type: 'text', text: 'y'.repeat(200_000) }] } }] }, async () => {
    await assert.rejects(getQuoteRecord(config, 'rec-1'), /feishu_base_record_invalid/)
  })
})

for (const [name, data, error] of [
  ['forbidden', { records: [], forbidden_record_ids: ['rec-1'] }, /feishu_base_record_forbidden/],
  ['absent', { records: [], absent_record_ids: ['rec-1'] }, /feishu_base_record_not_found/],
  ['wrong record', { records: [{ record_id: 'rec-other', fields: {} }] }, /feishu_base_record_invalid/],
  ['missing fields', { records: [{ record_id: 'rec-1' }] }, /feishu_base_record_invalid/],
  ['malformed fields', { records: [{ record_id: 'rec-1', fields: [] }] }, /feishu_base_record_invalid/],
  ['empty result', { records: [] }, /feishu_base_record_invalid/],
  ['conflicting result', { records: [{ record_id: 'rec-1', fields: {} }], forbidden_record_ids: ['rec-1'] }, /feishu_base_record_forbidden/],
] as const) {
  test(`quote read rejects ${name} without applying an empty or unrelated record`, async () => {
    await withResponse(data, async (calls) => {
      await assert.rejects(getQuoteRecord(config, 'rec-1'), error)
      assert.equal(calls.length, 1, 'do not fall back to a slow or unauthorized endpoint')
    })
  })
}
