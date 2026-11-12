import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { sendLaborSubmitReviewNotification } from './labor-feishu-notifications.js'

test('actual review sender survives preview rejection, sends one explicit card and reuses its receipt on retry', async t => {
  const original = globalThis.fetch
  const row = { id: 'notice', title: '待审核', recipient_union_id: 'on-test', labor_id: 'labor', business_id: 'GF202611110119', created_at: '2026-11-12T11:00:00Z',
    action_url: 'https://example.invalid/labor', feishu_record_id: 'record', feishu_message_id: null as string | null, feishu_image_key: null,
    quote_payload: { fields: { SKU: 'sample', 产品图: [{ file_token: 'file', tmp_url: 'https://open.feishu.cn/open-apis/drive/v1/medias/batch_get_tmp_download_url?extra=read%2Bcontext' }] } }, quoter_name: '报价员' }
  let sends = 0; let imageReads = 0; let sent = false
  const pool = { query: async (sql: string, params: unknown[]) => {
    if (sql.includes('FROM notifications n')) return { rows: [{ ...row }] }
    if (sql.includes('SET feishu_message_id')) row.feishu_message_id = params[1] as string
    if (sql.includes("SET feishu_status = 'sent'")) sent = true
    return { rows: [] }
  } } as unknown as Pool
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input))
    if (url.pathname.includes('tenant_access_token')) return Response.json({ code: 0, tenant_access_token: 'synthetic', expire: 7200 })
    if (url.pathname.includes('/drive/')) { imageReads++; assert.equal(url.searchParams.get('extra'), 'read+context'); return new Response(null, { status: 403 }) }
    if (url.pathname.endsWith('/im/v1/messages')) {
      sends++; const body = JSON.parse(String(init?.body)); const card = JSON.parse(body.content)
      assert.ok(JSON.stringify(card).includes('产品图暂时无法读取'))
      assert.ok(JSON.stringify(card).includes('GF202611110119'))
      assert.equal(card.body.elements.some((item: {tag: string}) => item.tag === 'img'), false)
      assert.equal(body.uuid, 'aibj-notice')
      return Response.json({ code: 0, data: { message_id: 'message-1' } })
    }
    throw new Error('unexpected request')
  }
  t.after(() => { globalThis.fetch = original })
  const config = loadConfig({ NODE_ENV: 'test', FEISHU_APP_ID: 'synthetic-app', FEISHU_APP_SECRET: 'synthetic-secret' })
  assert.equal(await sendLaborSubmitReviewNotification(pool, config, 'notice'), 'message-1')
  assert.equal(sent, true); assert.equal(sends, 1); assert.equal(imageReads, 1)
  assert.equal(await sendLaborSubmitReviewNotification(pool, config, 'notice'), 'message-1')
  assert.equal(sends, 1); assert.equal(imageReads, 1)
})
