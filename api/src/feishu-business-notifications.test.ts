import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { sendBusinessNotification } from './feishu-business-notifications.js'
import { feishuTextNotificationUuid } from './feishu-im-message.js'
import { businessNotificationCopy } from './business-notification-copy.js'

const id = '11111111-1111-4111-8111-111111111111'

test('production cards show permitted business information and recorded actors, preserving sent receipts', async (t) => {
  const sent: Record<string, unknown>[] = []
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input).includes('/auth/')) return Response.json({ code: 0, tenant_access_token: 'test-token', expire: 7200 })
    sent.push(JSON.parse(String(init?.body)))
    return Response.json({ code: 0, data: { message_id: 'om-enriched' } })
  })
  const config = loadConfig({ NODE_ENV: 'test', FEISHU_APP_ID: 'enrichment-app', FEISHU_APP_SECRET: 'test-secret' })
  for (const visible of [true, false]) {
    let receipt: string | null = null
    let reads = 0
    const pool = { query: async (sql: string) => {
      if (sql.includes('FROM notifications')) return { rows: [{ notification_type: 'production.confirm_cad', recipient_union_id: 'recipient',
        title: 'CAD 已退回重画', body: 'CAD已退回。\n下一步：请修改。\n原因：尺寸0\n第二行', entity_id: id,
        business_id: 'SC202611100015', actor_name: '实际业务员', created_at: '2026-11-12T01:00:00Z', feishu_message_id: receipt }] }
      if (sql.includes('UPDATE notifications')) { receipt = 'om-enriched'; return { rows: [] } }
      reads++
      if (sql.includes('FROM users')) return { rows: [{ id: 'recipient-user', gray_enabled: false }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'sales' }] }
      assert.match(sql, /po.salesperson_union_id =/)
      return { rows: visible ? [{ id, business_sku: '0', order_type: '样品' }] : [] }
    } } as unknown as Pool
    await sendBusinessNotification(pool, config, id)
    const card = String(sent.at(-1)!.content)
    assert.match(card, /生产单编号/)
    assert.match(card, /需要你处理/)
    assert.match(card, /尺寸0\\n第二行/)
    if (visible) { assert.match(card, /业务 SKU/); assert.match(card, /实际业务员/); assert.match(card, /订单类型/) }
    else assert.doesNotMatch(card, /业务 SKU|实际业务员|订单类型/)
    const before = sent.length; const beforeReads = reads
    await sendBusinessNotification(pool, config, id)
    assert.equal(sent.length, before); assert.equal(reads, beforeReads)
  }
})

test('production close requests use an actionable Feishu review card', async (t) => {
  const sent: Record<string, unknown>[] = []
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input).includes('/auth/')) return Response.json({ code: 0, tenant_access_token: 'test-token', expire: 7200 })
    sent.push(JSON.parse(String(init?.body)))
    return Response.json({ code: 0, data: { message_id: 'om-close-review' } })
  })
  const config = loadConfig({ NODE_ENV: 'test', FEISHU_APP_ID: 'close-app', FEISHU_APP_SECRET: 'test-secret', PUBLIC_BASE_URL: 'https://aibj.example' })
  const pool = { query: async (sql: string) => {
    if (sql.includes('FROM notifications')) return { rows: [{
      notification_type: 'production.request_close', recipient_union_id: 'on_closer',
      title: '生产单待审核结单', body: '黄彬琳已为生产单提交结单申请。\n下一步：请核对生产单及关联工费、合同，选择通过或拒绝。\n申请说明：测试说明',
      entity_id: id, business_id: 'SC202612070001', actor_name: '黄彬琳',
      created_at: '2026-12-07T06:03:21.975Z', feishu_message_id: null,
    }] }
    if (sql.includes('FROM users')) return { rows: [{ id: 'recipient-user', gray_enabled: false }] }
    if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'production_closer', workspace: 'production' }] }
    if (sql.includes('FROM production_orders')) return { rows: [{ id, business_sku: '111', order_type: '样品' }] }
    return { rows: [] }
  } } as unknown as Pool
  await sendBusinessNotification(pool, config, id)
  const card = JSON.parse(String(sent.at(-1)!.content))
  const serialized = JSON.stringify(card)
  assert.match(serialized, /通过结单/)
  assert.match(serialized, /拒绝结单/)
  assert.match(serialized, /"name":"reason"/)
  assert.match(serialized, /SC202612070001/)
  assert.match(serialized, /业务 SKU/)
  assert.match(serialized, /测试说明/)
})

test('product review Feishu cards show the confirmed SKU when business SKU is empty', async (t) => {
  const cards: string[] = []
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input).includes('/auth/')) return Response.json({ code: 0, tenant_access_token: 'test-token', expire: 7200 })
    cards.push(JSON.parse(String(init?.body)).content)
    return Response.json({ code: 0, data: { message_id: 'om-product-review' } })
  })
  const config = loadConfig({ NODE_ENV: 'test', FEISHU_APP_ID: 'product-review-app', FEISHU_APP_SECRET: 'test-secret' })
  for (const orderType of ['样品', '大货']) {
    const pool = { query: async (sql: string) => {
      if (sql.includes('FROM notifications')) return { rows: [{ notification_type: 'production.submit_sample_photos',
        recipient_union_id: 'recipient', title: `${orderType}待业务确认`, body: `${orderType}照片已提交（视频可选），等待业务确认${orderType}。`,
        entity_id: id, business_id: 'SC202612150001', created_at: '2026-12-15T06:57:55Z', feishu_message_id: null }] }
      if (sql.includes('FROM users')) return { rows: [{ id: 'recipient-user' }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'sales' }] }
      if (sql.includes('FROM production_orders')) return { rows: [{ id, business_sku: '', final_sku: 'CONFIRMED-001', order_type: orderType }] }
      return { rows: [] }
    } } as unknown as Pool
    await sendBusinessNotification(pool, config, id)
    assert.match(cards.at(-1)!, new RegExp(`${orderType}待业务确认`))
    assert.match(cards.at(-1)!, /最终 SKU/)
    assert.match(cards.at(-1)!, /CONFIRMED-001/)
    assert.doesNotMatch(cards.at(-1)!, /业务 SKU|未填写/)
  }
})

test('only media submission reminders omit record search; other production cards locate the notified order', async (t) => {
  const cards: Array<{ body: { elements: Array<{ behaviors?: Array<{ default_url: string }> }> } }> = []
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input).includes('/auth/')) return Response.json({ code: 0, tenant_access_token: 'test-token', expire: 7200 })
    cards.push(JSON.parse(JSON.parse(String(init?.body)).content))
    return Response.json({ code: 0, data: { message_id: 'om-navigation' } })
  })
  const config = loadConfig({ NODE_ENV: 'test', FEISHU_APP_ID: 'test-navigation-app', FEISHU_APP_SECRET: 'test-secret', PUBLIC_BASE_URL: 'https://aibj.example/', WEB_BASE_URL: 'http://127.0.0.1:5174' })
  const cases = [
    { type: 'production.procurement_ordered', title: '样品待提交影像', search: false, status: 'all' },
    { type: 'production.procurement_ordered', title: '大货待提交版种影像', search: false, status: 'all' },
    { type: 'production.procurement_ordered', title: '大货待提交模具影像', search: false, status: 'all' },
    { type: 'production.procurement_ordered', title: '大货待提交影像', search: false, status: 'all' },
    { type: 'production.confirm_mold', title: '大货待提交影像', search: false, status: 'all' },
    ...['confirm_order', 'submit_cad', 'confirm_cad', 'submit_mold_photos', 'submit_sample_photos', 'confirm_sample', 'confirm_remake', 'confirm_supplier', 'withdraw_submission', 'return_to_step', 'void', 'confirm_void', 'comment']
      .map((action) => ({ type: `production.${action}`, title: '待处理', search: true, status: action === 'confirm_void' ? 'void' : 'all' })),
    { type: 'production.void', title: '生产单已作废', search: true, status: 'void' },
  ]
  for (const record of [
    { businessId: 'SC202611100015', entityId: id },
    { businessId: null, entityId: id },
    { businessId: '  ', entityId: id },
    { businessId: null, entityId: null },
  ]) for (const item of cases) {
    const pool = { query: async (sql: string) => ({
      rows: sql.includes('FROM notifications') ? [{
        notification_type: item.type, title: item.title, body: '请处理当前生产单。',
        recipient_union_id: 'on-recipient', entity_id: record.entityId, business_id: record.businessId,
        created_at: '2026-11-11T10:32:44Z',
        action_url: 'https://old.example/production-orders/another-order?query=WRONG',
        feishu_message_id: null,
      }] : [],
    }) } as unknown as Pool
    await sendBusinessNotification(pool, config, id)
    const url = new URL(cards.at(-1)!.body.elements.at(-1)!.behaviors![0]!.default_url)
    assert.equal(url.origin, 'https://aibj.example')
    assert.equal(url.pathname, '/production-orders')
    const recordId = record.businessId?.trim() || record.entityId
    assert.equal(url.searchParams.get('query'), item.search ? recordId : null, `${item.type}: ${record.businessId}`)
    if (item.search && recordId) {
      assert.equal(url.searchParams.get('status'), item.status ?? 'all')
      assert.equal(url.searchParams.get('category'), '')
      assert.equal(url.searchParams.get('page'), '1')
    } else assert.equal(url.search, '')
  }
})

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
  const types = ['quote.comment', 'labor.comment', 'labor.contract_changed', 'production.comment', 'quote.comment_withdrawn', 'labor.comment_withdrawn', 'production.comment_withdrawn', 'production.submit_cad', 'production.procurement_ordered', 'quote.approve', 'quote.return', 'quote.transfer', 'quote.approved_updated', 'quote.recognition_success', 'quote.recognition_timeout', 'quote.pre_recognition', 'alert.aggregate.summary']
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
    const expectedUrl = type === 'production.procurement_ordered' ? 'https://aibj.example/production-orders'
      : type.startsWith('production.') ? 'https://aibj.example/production-orders?query=business-id-1&status=all&category=&page=1'
        : 'https://aibj.example/detail/1'
    assert.deepEqual(button.behaviors, [{ type: 'open_url', default_url: expectedUrl }], type)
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
