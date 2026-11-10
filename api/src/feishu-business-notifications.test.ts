import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { sendBusinessNotification } from './feishu-business-notifications.js'
import { feishuTextNotificationUuid } from './feishu-im-message.js'
import { businessNotificationCopy } from './business-notification-copy.js'

const id = '11111111-1111-4111-8111-111111111111'

test('business notifications send cards with stable IDs, times and union-id recipients', async (t) => {
  const sent: Array<{ url: URL; body: Record<string, unknown> }> = []
  let failSend = false
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    if (url.pathname.includes('/auth/')) return Response.json({ code: 0, tenant_access_token: 'test-token', expire: 7200 })
    sent.push({ url, body: JSON.parse(String(init?.body)) as Record<string, unknown> })
    if (failSend) return Response.json({ code: 10001, msg: 'test_send_failed' })
    return Response.json({ code: 0, data: { message_id: 'om-test' } })
  })
  const config = loadConfig({ NODE_ENV: 'test', FEISHU_APP_ID: 'test-app', FEISHU_APP_SECRET: 'test-secret', PUBLIC_BASE_URL: 'https://aibj.example/', WEB_BASE_URL: 'http://127.0.0.1:5174' })
  const types = ['quote.comment', 'labor.comment', 'production.comment', 'production.submit_cad', 'production.procurement_ordered', 'quote.approve', 'quote.return', 'quote.transfer', 'quote.approved_updated', 'quote.recognition_success', 'quote.recognition_timeout', 'quote.pre_recognition', 'alert.aggregate.summary']
  for (const type of types) {
    let persistedMessage: string | null = null
    let updates = 0
    const pool = { query: async (sql: string, params: unknown[]) => {
      if (sql.includes('FROM notifications')) {
        assert.match(sql, /delivery_channel = 'feishu'/)
        return { rows: [{ notification_type: type, recipient_union_id: 'on-recipient', title: '待处理', body: '已有业务更新。', entity_id: 'business-id-1', created_at: '2026-10-26T02:05:09Z', action_url: type.startsWith('production.') ? 'https://aibj.example/production-orders/business-id-1?from=notification' : 'https://aibj.example/detail/1', feishu_message_id: persistedMessage }] }
      }
      assert.match(sql, /feishu_status = 'sent'/)
      persistedMessage = params[1] as string
      updates += 1
      return { rows: [] }
    } } as unknown as Pool
    const before = sent.length
    assert.equal(await sendBusinessNotification(pool, config, id), 'om-test')
    assert.equal(await sendBusinessNotification(pool, config, id), 'om-test')
    assert.equal(sent.length, before + 1, type)
    assert.equal(updates, 1, type)
    const message = sent.at(-1)!
    assert.equal(message.url.searchParams.get('receive_id_type'), 'union_id')
    assert.equal(message.body.receive_id, 'on-recipient')
    assert.equal(message.body.msg_type, 'interactive')
    assert.equal(message.body.uuid, feishuTextNotificationUuid(type, id))
    const card = JSON.parse(String(message.body.content))
    assert.equal(card.schema, '2.0')
    assert.match(JSON.stringify(card), /business-id-1/)
    assert.match(JSON.stringify(card), /2026-10-26 10:05:09/)
    const button = card.body.elements.at(-1)
    assert.deepEqual(button.behaviors, [{ type: 'open_url', default_url: type.startsWith('production.') ? 'https://aibj.example/production-orders' : 'https://aibj.example/detail/1' }], type)
    if (type.startsWith('production.')) assert.equal(button.text.content, '查看生产列表', type)
  }
  let updates = 0
  const failingPool = { query: async (sql: string) => {
    if (!sql.includes('FROM notifications')) { updates += 1; return { rows: [] } }
    return { rows: [{ notification_type: 'production.submit_cad', recipient_union_id: 'on-recipient', title: 'CAD 待确认', body: '请确认 CAD。', entity_id: 'order-1', created_at: '2026-10-26T02:05:09Z', action_url: null, feishu_message_id: null }] }
  } } as unknown as Pool
  failSend = true
  await assert.rejects(sendBusinessNotification(failingPool, config, id), /test_send_failed/)
  assert.equal(updates, 0)
  const failedUuid = sent.at(-1)!.body.uuid
  failSend = false
  await sendBusinessNotification(failingPool, config, id)
  assert.equal(sent.at(-1)!.body.uuid, failedUuid)
  assert.equal(updates, 1)
})

test('missing or non-Feishu records are not sent, and dedicated senders restrict types', async () => {
  const config = loadConfig({ NODE_ENV: 'test' })
  const pool = { query: async (sql: string, params: unknown[]) => {
    assert.match(sql, /delivery_channel = 'feishu'/)
    assert.match(sql, /notification_type = ANY/)
    assert.deepEqual(params, [id, ['quote.comment']])
    return { rows: [] }
  } } as unknown as Pool
  await assert.rejects(sendBusinessNotification(pool, config, id, ['quote.comment']), /notification_not_found/)
})

test('content supplies specific next steps, avoids duplicate instructions and keeps literal reasons', () => {
  assert.match(businessNotificationCopy('quote.comment', '评论提醒', null).body, /有一项业务更新/)
  assert.match(businessNotificationCopy('production.submit_cad', 'CAD 待确认', undefined).body, /请查看详情/)
  assert.match(businessNotificationCopy('quote.return', '报价已退回', '原因：价格待核对').body, /原因：价格待核对.*\n下一步：.*重新提交审核/s)
  assert.match(businessNotificationCopy('quote.recognition_success', '识别已完成', '识别结果已返回').body, /核对识别结果/)
  assert.match(businessNotificationCopy('quote.comment', '新评论', '张三新增评论').body, /完整评论及附件/)
  const copy = businessNotificationCopy('production.submit_cad', 'CAD 待确认', '已提交。\n下一步：请确认。')
  assert.equal((copy.body.match(/下一步：/g) ?? []).length, 1)
  assert.equal(businessNotificationCopy('quote.pre_recognition', '预识别完成', '').recordLabel, '预识别任务 ID')
  assert.equal(businessNotificationCopy('quote.pre_recognition', '预识别完成', '').buttonLabel, '查看识别任务')
  assert.equal(businessNotificationCopy('production.confirm_sample', '样品已转大货，待确认供应商', '').tone, 'info')
  assert.equal(businessNotificationCopy('quote.return', '报价已退回', '原因：作废').tone, 'warning')
  assert.equal(businessNotificationCopy('production.void', '待确认作废', '').tone, 'warning')
  assert.equal(businessNotificationCopy('production.void', '生产单已作废', '').tone, 'danger')
  assert.equal(businessNotificationCopy('production.confirm_void', '已作废', '').tone, 'danger')
  assert.equal(businessNotificationCopy('production.confirm_remake', '已确认退货', '').tone, 'danger')
})
