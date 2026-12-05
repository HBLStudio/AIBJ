import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { handleNotificationJob } from './notification-jobs.js'

test('supplier departure notification job delivers the aggregate notice to the union-id recipient', async () => {
  const originalFetch = globalThis.fetch
  const messages: Array<{ url: string; body: Record<string, unknown> }> = []
  globalThis.fetch = (async (input, init) => {
    const url = String(input)
    if (url.includes('/auth/v3/tenant_access_token/internal')) return new Response(JSON.stringify({ tenant_access_token: 'synthetic-tenant-token' }))
    if (!url.includes('/im/v1/messages')) throw new Error('Unexpected network request')
    messages.push({ url, body: JSON.parse(String(init?.body)) })
    return new Response(JSON.stringify({ code: 0, data: { message_id: 'om_test_supplier_departure' } }))
  }) as typeof fetch
  const queries: string[] = []
  const pool = { query: async (sql: string) => {
    queries.push(sql)
    if (sql.includes('FROM notifications')) return { rows: [{ recipient_union_id: 'on_editor', title: '供应商采购员已离职，待重新指派',
      body: '采购甲已离职，已自动清空 2 家供应商的采购员。', entity_id: null, business_id: null,
      notification_type: 'supplier.roster.purchaser_departed', created_at: '2026-11-03T00:00:00Z',
      action_url: 'https://app.example.test/data?table=供应商花名册', feishu_message_id: null }] }
    if (sql.includes('LEFT JOIN data_table_grants')) return { rows: [{ category: '供应商花名册', permission: 'edit', manager: false, roster_blocked: false }] }
    return { rows: [], rowCount: 1 }
  } }
  try {
    assert.equal(await handleNotificationJob(pool as never, loadConfig({ FEISHU_APP_ID: 'test-app', FEISHU_APP_SECRET: 'synthetic-app-secret' }),
      { job_type: 'feishu.notification.supplier.roster' }, { notificationId: 'notice-1' }), true)
    assert.equal(messages.length, 1)
    assert.equal(new URL(messages[0]!.url).searchParams.get('receive_id_type'), 'union_id')
    assert.equal(messages[0]!.body.receive_id, 'on_editor')
    assert.match(String(messages[0]!.body.content), /2 家供应商/)
    assert.match(String(messages[0]!.body.content), /打开供应商花名册/)
    assert.equal(queries.some((sql) => sql.includes("feishu_status = 'sent'")), true)
  } finally { globalThis.fetch = originalFetch }
})

test('queued roster jobs finish without delivery when the recipient now has an ordinary sales assignment', async t => {
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('external_delivery_forbidden') })
  const queries: string[] = []
  const pool = { query: async (sql: string) => {
    queries.push(sql)
    if (sql.includes('FROM notifications')) return { rows: [{ recipient_union_id: 'on_sales', notification_type: 'supplier.roster.duplicates', feishu_message_id: null }] }
    if (sql.includes('LEFT JOIN data_table_grants')) return { rows: [{ category: '供应商花名册', permission: 'edit', manager: true, roster_blocked: true }] }
    return { rows: [], rowCount: 1 }
  } }
  assert.equal(await handleNotificationJob(pool as never, loadConfig({ NODE_ENV: 'test' }),
    { job_type: 'feishu.notification.supplier.roster' }, { notificationId: 'blocked-notice' }), true)
  assert.ok(queries.some(sql => sql.includes("feishu_status = 'not_applicable'")))
  assert.equal(queries.some(sql => sql.includes("feishu_status = 'sent'")), false)
})

test('duplicate summary uses a registered UUID and a warning action to the roster', async () => {
  const { businessNotificationCopy } = await import('../../api/src/business-notification-copy.js')
  const { feishuTextNotificationUuid } = await import('../../api/src/feishu-im-message.js')
  const copy = businessNotificationCopy('supplier.roster.duplicates', '供应商重复归属预警', '公司甲：采购甲、采购乙')
  assert.equal(copy.tone, 'warning')
  assert.equal(copy.buttonLabel, '打开供应商花名册')
  assert.match(copy.body, /核对同名供应商/)
  assert.equal(feishuTextNotificationUuid('supplier.roster.duplicates', '00000000-0000-4000-8000-000000000001'), 'aibj-sdu-00000000-0000-4000-8000-000000000001')
})

test('contract status change notification job delivers Feishu card and completes outbox', async () => {
  const originalFetch = globalThis.fetch
  const messages: Array<{ url: string; body: Record<string, unknown> }> = []
  globalThis.fetch = (async (input, init) => {
    const url = String(input)
    if (url.includes('/auth/v3/tenant_access_token/internal')) return new Response(JSON.stringify({ tenant_access_token: 'synthetic-tenant-token' }))
    if (!url.includes('/im/v1/messages')) throw new Error('Unexpected network request')
    messages.push({ url, body: JSON.parse(String(init?.body)) })
    return new Response(JSON.stringify({ code: 0, data: { message_id: 'om_contract_change' } }))
  }) as typeof fetch
  const queries: string[] = []
  const notificationId = '00000000-0000-4000-8000-000000000099'
  const pool = { query: async (sql: string) => {
    queries.push(sql)
    if (sql.includes('FROM notifications n')) return { rows: [{
      test_record_delivery_allowed: true,
      id: notificationId,
      notification_type: 'contract.status_changed',
      title: '已下发合同的工费审核已撤回',
      body: '变更前合同下发状态：已下发供应商\n变更后合同状态：撤回工费审核\n操作人：吴缺\n操作时间（北京时间）：2026-11-25 09:16:44\n操作内容：老板撤回工费审核通过\n下一步：原合同已下发供应商，请及时联系供应商暂缓。',
      entity_type: 'supplier_contract',
      entity_id: 'contract-99',
      recipient_union_id: 'on_purchaser',
      action_url: 'https://app.example.test/supplier-contracts/contract-99',
      feishu_message_id: null,
      feishu_image_key: null,
      created_at: '2026-11-25T01:16:44Z',
      actor_name: '吴缺',
      business_id: 'HT202611250099',
      feishu_record_id: null,
      supplier_name: '广州番禺玉玛丽',
      quote_payload: { fields: { SKU: 'GHF774-18K-B', 材质: 'S925', 款式: '耳圈' } },
    }] }
    return { rows: [], rowCount: 1 }
  } }
  try {
    const { jobLeasePriority } = await import('./job-priority.js')
    assert.equal(jobLeasePriority('feishu.notification.contract.status'), 0)
    assert.equal(await handleNotificationJob(pool as never, loadConfig({ FEISHU_APP_ID: 'test-app', FEISHU_APP_SECRET: 'synthetic-app-secret' }),
      { job_type: 'feishu.notification.contract.status' }, { notificationId, outboxId: 'outbox-99' }), true)
    assert.equal(messages.length, 1)
    assert.equal(messages[0]!.body.receive_id, 'on_purchaser')
    assert.match(String(messages[0]!.body.content), /已下发供应商/)
    assert.match(String(messages[0]!.body.content), /撤回工费审核/)
    assert.match(String(messages[0]!.body.content), /吴缺/)
    assert.equal(queries.some((sql) => sql.includes("UPDATE outbox_messages SET status = 'completed'")), true)
  } finally { globalThis.fetch = originalFetch }
})
