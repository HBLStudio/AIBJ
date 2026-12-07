import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { sendQuoteReviewNotification } from './feishu-notifications.js'
import { sendLaborOutcomeNotification, sendLaborSubmitReviewNotification } from './labor-feishu-notifications.js'

test('quote, labor review and contract senders prefer business IDs and keep legacy fallback, times and receipts', async (t) => {
  const messages: Array<Record<string, unknown>> = []
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input).includes('/auth/')) return Response.json({ code: 0, tenant_access_token: 'test-token', expire: 7200 })
    messages.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
    return Response.json({ code: 0, data: { message_id: 'om-sent' } })
  })
  const config = loadConfig({ NODE_ENV: 'test', FEISHU_APP_ID: 'test-app', FEISHU_APP_SECRET: 'test-secret' })
  for (const businessIds of [false, true]) for (const kind of ['quote', 'labor', 'contract'] as const) {
    let storedMessageId: string | null = null
    const queries: string[] = []
    const businessId = kind === 'quote' ? 'BJ202610260001' : 'GF202610260001'
    const row = {
      business_id: businessIds ? businessId : null,
      id: '11111111-1111-4111-8111-111111111111', recipient_union_id: 'on-recipient',
      action_url: 'https://aibj.example/' + (kind === 'contract' ? 'supplier-contracts/contract-1' : 'detail/1'),
      feishu_image_key: null, quote_id: 'quote-local-id', labor_id: 'labor-local-id',
      feishu_record_id: 'rec-external-reference', created_at: '2026-10-26T02:05:09Z',
      quote_payload: { fields: { SKU: 'NOT-A-RECORD-ID', 材质: 'S925', 款式: '戒指' } },
      salesperson_name: '业务员甲', quoter_name: '报价员甲', actor_name: '审核人甲',
      notification_type: 'labor.supplier_contract', body: '审核人甲 已审核通过工费。',
    }
    const pool = { query: async (sql: string, params: unknown[]) => {
      queries.push(sql)
      if (sql.includes('FROM notifications n')) return { rows: [{ ...row, feishu_message_id: storedMessageId }] }
      if (sql.includes('UPDATE notifications')) storedMessageId = params[1] as string
      return { rows: [] }
    } } as unknown as Pool
    const sender = kind === 'quote' ? sendQuoteReviewNotification : kind === 'labor' ? sendLaborSubmitReviewNotification : sendLaborOutcomeNotification
    const before = messages.length
    assert.equal(await sender(pool, config, row.id), 'om-sent')
    assert.equal(await sender(pool, config, row.id), 'om-sent')
    assert.equal(messages.length, before + 1)
    const card = JSON.parse(String(messages.at(-1)!.content))
    const metadata = card.body.elements.find((item: { element_id?: string }) => item.element_id === 'notification_metadata')
    const recordField = metadata.fields[0].text.content
    assert.ok(recordField.endsWith(businessIds ? businessId : kind === 'quote' ? 'quote-local-id' : 'labor-local-id'))
    assert.ok(!recordField.includes('NOT-A-RECORD-ID'))
    assert.ok(!recordField.includes('rec-external-reference'))
    assert.match(metadata.fields[1].text.content, /通知时间（北京时间）\n2026-10-26 10:05:09/)
    assert.equal(messages.at(-1)!.msg_type, 'interactive')
    if (kind === 'quote') assert.ok(queries.some((sql) => sql.includes('q.feishu_record_id, n.created_at')))
    if (kind === 'contract') {
      assert.match(recordField, /^关联工费 ID/)
      assert.equal(card.header.subtitle.content, '尚达 PCM · 合同下单')
      assert.deepEqual(card.body.elements.at(-1).behaviors, [{ type: 'open_url', default_url: row.action_url }])
    }
  }
})
