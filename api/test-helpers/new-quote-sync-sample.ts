import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { syncNewQuoteFromFeishu } from '../src/new-quote-sync.js'
import { transferFixture, uuid } from './labor-transfer-scope.js'

export async function inboundSampleFixture(t: TestContext) {
  const f = await transferFixture(t)
  for (const table of ['feishu_record_links', 'jobs', 'outbox_messages']) {
    await f.pool.query(`CREATE TABLE ${table} (LIKE public.${table} INCLUDING ALL)`)
  }
  await f.installBusinessTriggers()
  for (const [id, name, amount, plate] of [[104, '正式样品供应商', 21, 3], [105, '测试样品供应商', 109, 9]] as const) {
    await f.pool.query(`UPDATE production_quotes SET supplier_name=$2,
      payload=jsonb_set(payload,'{fields,供应商}',to_jsonb($2::text)) WHERE id=$1`, [uuid(id), name])
    await f.pool.query('UPDATE labor_fee_confirmations SET final_amount=$2,final_plate_fee=$3 WHERE production_quote_id=$1', [uuid(id), amount, plate])
    await f.pool.query(`UPDATE labor_detail_sets SET rows=$2 WHERE labor_fee_confirmation_id=$1`,
      [uuid(id + 100), JSON.stringify([{ id: `sample-${id}`, unitPrice: String(amount) }])])
  }
  let incoming: Record<string, unknown> = {}
  const requests: string[] = []
  t.mock.method(globalThis, 'fetch', async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(String(input))
    if (url.pathname.includes('/auth/')) return Response.json({ tenant_access_token: 'inbound-sample-test-token' })
    assert.ok(url.pathname.endsWith('/records/batch_get'), 'only the external record read is stubbed')
    assert.equal(url.searchParams.get('user_id_type'), 'union_id')
    assert.equal(init?.method, 'POST')
    const recordId = JSON.parse(String(init?.body)).record_ids[0] as string
    requests.push(recordId)
    return Response.json({ code: 0, data: { records: [{ record_id: recordId, fields: incoming }] } })
  })
  const config = loadConfig({
    NODE_ENV: 'test', FEISHU_APP_ID: 'inbound-sample-test-app', FEISHU_APP_SECRET: 'inbound-sample-test-secret',
    FEISHU_LABOR_CONTRACT_BASE_TOKEN: 'inbound-sample-test-base', FEISHU_NEW_QUOTE_TABLE_ID: 'inbound-sample-test-table',
  })
  const fields = (extra: Record<string, unknown> = {}) => ({
    SKU: 'SAMPLE-MATCH', 材质: 'S925', 款式: '吊坠', 订单类型: ['大货'], 数量: [40], 下单数量: 40,
    业务员: [{ id: 'on_transfer_design', id_type: 'union_id' }],
    报价员: [{ id: 'on_transfer_worker', id_type: 'union_id' }],
    供应商: '入站供应商', 修改供应商: '', 工费: 7, 给供应商的版费: 0,
    确认工费状态: '报价处理', 合同状态: '未下发', ...extra,
  })
  const sync = (recordId: string, value: Record<string, unknown>, revision = '1') => {
    incoming = value
    return syncNewQuoteFromFeishu(f.pool, config, recordId, revision)
  }
  const state = async (id: string) => (await f.pool.query(
    `SELECT pq.*,l.id AS labor_id,l.final_amount AS labor_amount,l.final_price,l.final_plate_fee,l.snapshot,
      d.rows AS detail_rows,c.payload AS contract_payload,c.final_amount AS contract_amount,c.supplier_name AS contract_supplier
      FROM production_quotes pq JOIN labor_fee_confirmations l ON l.production_quote_id=pq.id
      JOIN supplier_contracts c ON c.production_quote_id=pq.id
      LEFT JOIN labor_detail_sets d ON d.labor_fee_confirmation_id=l.id WHERE pq.id=$1`, [id],
  )).rows[0]
  return { ...f, config, fields, sync, state, requests }
}
