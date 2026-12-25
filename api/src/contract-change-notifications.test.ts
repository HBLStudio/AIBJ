import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerLaborWorkspaceActionRoutes } from './labor-workspace-action-routes.js'
import { registerProductionWorkspaceRoutes } from './production-order-workspace.js'
import { jobTypeLabel } from '../../shared/job-labels.js'
import { operationsLogTypeLabel } from '../../shared/operations-log-labels.js'
import { businessNotificationCopy } from './business-notification-copy.js'
import {
  CONTRACT_CHANGE_JOB_TYPE,
  contractIssueStatusLabel,
  isContractInPurchaserScope,
  notifyContractFieldsChanged,
  notifyLaborContractStatusChange,
  notifyProductionOrderContractVoided,
  parseContractChangeBody,
  sendContractChangeNotification,
} from './contract-change-notifications.js'
import { feishuTextNotificationUuid } from './feishu-im-message.js'
import { enqueueLaborSuccessFeishu } from './labor-outcome-notifications.js'

const webConfig = { PUBLIC_BASE_URL: 'https://aibj.example', WEB_BASE_URL: null }

function mockNotifyPool(options?: {
  contractId?: string | null
  extraNotifyUsers?: string[]
  linkedVoidContracts?: Array<Record<string, unknown>>
}) {
  const calls: Array<{ sql: string; values?: unknown[] }> = []
  let seq = 0
  return {
    calls,
    query: async (sql: string, values?: unknown[]) => {
      calls.push({ sql, values })
      if (sql.includes('FROM supplier_contracts') && sql.includes('WHERE production_quote_id = $1')) {
        return { rows: options?.contractId === null ? [] : [{ id: options?.contractId ?? 'contract-1' }] }
      }
      if (sql.includes('FROM users u') && values?.[0] === '黄亚晓') {
        return { rows: (options?.extraNotifyUsers ?? ['on-huang']).map((id) => ({ feishu_union_id: id })) }
      }
      if (sql.includes('FROM production_orders po') && sql.includes('JOIN supplier_contracts c')) {
        return { rows: options?.linkedVoidContracts ?? [] }
      }
      if (sql.includes('FROM audit_logs')) return { rows: [{ id: 'audit-1' }] }
      seq += 1
      return { rows: [{ id: `row-${seq}` }] }
    },
  } as unknown as { calls: typeof calls; query: Pool['query'] }
}

test('contract issue status labels and metadata registrations match project conventions', () => {
  assert.equal(contractIssueStatusLabel(null), '未下发供应商')
  assert.equal(contractIssueStatusLabel('未下发'), '未下发供应商')
  assert.equal(contractIssueStatusLabel('已下发'), '已下发供应商')
  assert.equal(contractIssueStatusLabel('已变更'), '合同已变更')
  assert.equal(contractIssueStatusLabel('已撤回'), '撤回工费审核')
  assert.equal(contractIssueStatusLabel('已作废'), '已作废')

  assert.equal(jobTypeLabel(CONTRACT_CHANGE_JOB_TYPE), '合同变更通知')
  assert.equal(operationsLogTypeLabel('notification', 'contract.status_changed'), '合同状态变更通知')
  assert.equal(operationsLogTypeLabel('notification', 'contract.voided'), '供应商合同作废通知')
  assert.equal(feishuTextNotificationUuid('contract.status_changed', '00000000-0000-4000-8000-000000000001'), 'aibj-csc-00000000-0000-4000-8000-000000000001')
  assert.equal(feishuTextNotificationUuid('contract.voided', '00000000-0000-4000-8000-000000000002'), 'aibj-cvd-00000000-0000-4000-8000-000000000002')
  assert.equal(businessNotificationCopy('contract.status_changed', '合同审核已撤回', '内容').tone, 'warning')
  assert.equal(businessNotificationCopy('contract.voided', '供应商合同已作废', '内容').tone, 'danger')
})

test('purchaser contract notifications follow contract workspace visibility', () => {
  assert.equal(isContractInPurchaserScope('审核通过', '已下发'), true)
  assert.equal(isContractInPurchaserScope('审核通过', '已撤回'), true)
  assert.equal(isContractInPurchaserScope('老板审核', '已撤回'), true)
  assert.equal(isContractInPurchaserScope('报价处理', '已撤回'), true)
  assert.equal(isContractInPurchaserScope('报价处理', '未下发'), false)
  assert.equal(isContractInPurchaserScope('老板审核', '已变更'), false)
})

test('withdraw_approval notifies purchaser with before/after issue status, operator, time, reason and extra CC', async () => {
  const pool = mockNotifyPool({ contractId: 'contract-1', extraNotifyUsers: ['on-huang'] })
  const handled = await enqueueLaborSuccessFeishu(pool, {
    action: 'withdraw_approval',
    operatorUnionId: 'on-boss',
    operatorName: '吴缺',
    laborId: 'labor-1',
    productionQuoteId: 'pq-1',
    feishuRecordId: 'rec-1',
    actionUrl: 'https://aibj.example/labor-fee/rec-1',
    purchaserUnionId: 'on-purchaser',
    supplierName: '广州番禺玉锦福',
    beforeContractStatus: '已下发',
    afterContractStatus: '已撤回',
    actedAt: '2026-11-25T01:16:44.000Z',
    auditId: 'audit-withdraw-1',
    config: webConfig,
    reason: '工费核算有误',
  })
  // Returns false so quoter still receives the existing in-app action notification.
  assert.equal(handled, false)
  const inserted = pool.calls.filter((call) => call.sql.includes('INSERT INTO notifications'))
  assert.deepEqual(inserted.map((call) => call.values?.[0]), ['on-purchaser', 'on-huang'])
  const first = inserted[0]!
  assert.equal(first.values?.[1], 'contract.status_changed')
  assert.equal(first.values?.[2], '已下发合同的工费审核已撤回')
  assert.equal(first.values?.[4], 'supplier_contract')
  assert.equal(first.values?.[5], 'contract-1')
  assert.equal(first.values?.[6], 'https://aibj.example/supplier-contracts/contract-1')
  assert.equal(first.values?.[8], 'on-boss')
  const parsed = parseContractChangeBody(String(first.values?.[3]))
  assert.equal(parsed.beforeStatus, '已下发供应商')
  assert.equal(parsed.afterStatus, '撤回工费审核')
  assert.equal(parsed.operatorName, '吴缺')
  assert.equal(parsed.actedAtText, '2026-11-25 09:16:44')
  assert.match(parsed.operationContent, /老板撤回工费审核通过/)
  assert.match(parsed.operationContent, /工费核算有误/)
  assert.match(parsed.nextStep, /原合同已下发供应商/)
  const jobs = pool.calls.filter((call) => call.sql.includes('INSERT INTO jobs'))
  assert.equal(jobs.length, 2)
  assert.equal(jobs[0]!.values?.[1], CONTRACT_CHANGE_JOB_TYPE)
})

test('update_labor notifies purchaser with pre-withdrawal status and operation details', async () => {
  const pool = mockNotifyPool({ contractId: 'contract-2' })
  const handled = await enqueueLaborSuccessFeishu(pool, {
    action: 'update_labor',
    operatorUnionId: 'on-quoter',
    operatorName: '黄晴晴',
    laborId: 'labor-2',
    productionQuoteId: 'pq-2',
    feishuRecordId: null,
    actionUrl: 'https://aibj.example/labor-fee/labor-2',
    purchaserUnionId: 'on-purchaser',
    supplierName: '广州番禺玉玛丽',
    beforeContractStatus: '已下发',
    afterContractStatus: '已撤回',
    actedAt: '2026-11-23T09:59:58.000Z',
    auditId: 'audit-update-1',
    config: webConfig,
  })
  assert.equal(handled, true)
  const inserted = pool.calls.filter((call) => call.sql.includes('INSERT INTO notifications'))
  assert.equal(inserted.length, 1)
  assert.equal(inserted[0]!.values?.[0], 'on-purchaser')
  assert.equal(inserted[0]!.values?.[1], 'contract.status_changed')
  assert.equal(inserted[0]!.values?.[6], 'https://aibj.example/supplier-contracts/contract-2')
  const parsed = parseContractChangeBody(String(inserted[0]!.values?.[3]))
  assert.equal(parsed.beforeStatus, '已下发供应商')
  assert.equal(parsed.afterStatus, '撤回工费审核')
  assert.equal(parsed.operatorName, '黄晴晴')
  assert.equal(parsed.actedAtText, '2026-11-23 17:59:58')
  assert.match(parsed.operationContent, /跟单员在生产工作台提交更新工费/)
})

test('re-approval from withdrawn sends contract.status_changed without duplicating labor.supplier_contract', async () => {
  const pool = mockNotifyPool({ contractId: 'contract-3' })
  assert.equal(await enqueueLaborSuccessFeishu(pool, {
    action: 'approve',
    operatorUnionId: 'on-boss',
    operatorName: '吴缺',
    laborId: 'labor-3',
    productionQuoteId: 'pq-3',
    feishuRecordId: 'rec-3',
    actionUrl: 'https://aibj.example/labor-fee/rec-3',
    extraUnionIds: ['on-quoter'],
    purchaserUnionId: 'on-purchaser',
    supplierName: '广州番禺玉玛丽',
    contractActionUrl: 'https://aibj.example/supplier-contracts/rec-3',
    beforeContractStatus: '已撤回',
    afterContractStatus: '已变更',
    actedAt: '2026-11-25T01:16:44.000Z',
    auditId: 'audit-reapprove-1',
    config: webConfig,
  }), true)
  const inserted = pool.calls.filter((call) => call.sql.includes('INSERT INTO notifications'))
  assert.deepEqual(inserted.map((call) => [call.values?.[0], call.values?.[1]]), [
    ['on-quoter', 'labor.approve'],
    ['on-purchaser', 'contract.status_changed'],
  ])
  const purchaserNotice = inserted[1]!
  assert.equal(purchaserNotice.values?.[2], '合同已变更，待重新下发供应商')
  const parsed = parseContractChangeBody(String(purchaserNotice.values?.[3]))
  assert.equal(parsed.beforeStatus, '撤回工费审核')
  assert.equal(parsed.afterStatus, '合同已变更')
  assert.equal(parsed.operatorName, '吴缺')
  assert.match(parsed.operationContent, /老板重新审核通过工费/)
})

test('field saves notify purchaser when an approved or issued contract changes, and stay silent for pre-approval drafts', async () => {
  const issuedPool = mockNotifyPool({ contractId: 'contract-4' })
  await notifyContractFieldsChanged(issuedPool, webConfig, {
    operatorUnionId: 'on-editor',
    operatorName: '黄晴晴',
    change: {
      laborId: 'labor-4',
      productionQuoteId: 'pq-4',
      contractId: 'contract-4',
      feishuRecordId: 'rec-4',
      laborStatus: '审核通过',
      beforeContractStatus: '已下发',
      afterContractStatus: '已变更',
      beforeSupplierName: '原供应商',
      afterSupplierName: '新供应商',
      beforePurchaserUnionId: 'on-buyer-old',
      afterPurchaserUnionId: 'on-buyer-new',
      beforeFinalPrice: '19.000',
      afterFinalPrice: '26.000',
      beforeFinalPlateFee: '80.00',
      afterFinalPlateFee: '100.00',
      beforeRequirements: '旧要求',
      afterRequirements: '新要求',
      auditId: 'audit-save-1',
      actedAt: '2026-11-25T02:00:00.000Z',
      sourceAction: 'contract.fields.save',
    },
  })
  const inserted = issuedPool.calls.filter((call) => call.sql.includes('INSERT INTO notifications'))
  assert.deepEqual(inserted.map((call) => call.values?.[0]), ['on-buyer-new', 'on-buyer-old'])
  const parsed = parseContractChangeBody(String(inserted[0]!.values?.[3]))
  assert.equal(parsed.beforeStatus, '已下发供应商')
  assert.equal(parsed.afterStatus, '合同已变更')
  assert.equal(parsed.operatorName, '黄晴晴')
  assert.match(parsed.operationContent, /最终价格：¥19\.000 → ¥26\.000/)
  assert.match(parsed.operationContent, /最终版费：¥80\.00 → ¥100\.00/)
  assert.match(parsed.operationContent, /供应商：原供应商 → 新供应商/)
  assert.match(parsed.operationContent, /生产要求已更新/)

  const draftPool = mockNotifyPool({ contractId: 'contract-draft' })
  await notifyContractFieldsChanged(draftPool, webConfig, {
    operatorUnionId: 'on-quoter',
    operatorName: '报价员',
    change: {
      laborId: 'labor-draft',
      productionQuoteId: 'pq-draft',
      laborStatus: '报价处理',
      beforeContractStatus: '未下发',
      afterContractStatus: '未下发',
      beforeFinalPrice: '10.000',
      afterFinalPrice: '12.000',
      beforePurchaserUnionId: 'on-buyer',
      afterPurchaserUnionId: 'on-buyer',
      actedAt: '2026-11-25T02:00:00.000Z',
      sourceAction: 'labor.fields.save',
    },
  })
  assert.equal(draftPool.calls.some((call) => call.sql.includes('INSERT INTO notifications')), false)
})

test('production order void notifies linked contract purchasers with pre-void status, actor, time and void reason', async () => {
  const pool = mockNotifyPool({
    extraNotifyUsers: ['on-huang'],
    linkedVoidContracts: [{
      contract_id: 'contract-void-1',
      production_quote_id: 'pq-void-1',
      labor_id: 'labor-void-1',
      feishu_record_id: 'rec-void-1',
      contract_status: '已下发',
      purchaser_union_id: 'on-purchaser',
      supplier_name: '向先生',
      void_confirmed_at: '2026-11-27T08:30:00.000Z',
      audit_id: 'audit-void-1',
      prior_void_reason: '客户取消订单',
    }],
  })
  const ids = await notifyProductionOrderContractVoided(pool, webConfig, {
    orderId: 'order-1',
    action: 'confirm_void',
    operatorUnionId: 'on-follower',
    operatorName: '跟单甲',
    reason: '',
    actedAt: '2026-11-27T08:30:00.000Z',
  })
  assert.equal(ids.length, 2)
  const inserted = pool.calls.filter((call) => call.sql.includes('INSERT INTO notifications'))
  assert.deepEqual(inserted.map((call) => call.values?.[0]), ['on-purchaser', 'on-huang'])
  assert.equal(inserted[0]!.values?.[1], 'contract.voided')
  assert.equal(inserted[0]!.values?.[2], '已下发供应商合同已作废')
  assert.equal(inserted[0]!.values?.[4], 'supplier_contract')
  assert.equal(inserted[0]!.values?.[5], 'contract-void-1')
  const parsed = parseContractChangeBody(String(inserted[0]!.values?.[3]))
  assert.equal(parsed.beforeStatus, '已下发供应商')
  assert.equal(parsed.afterStatus, '已作废')
  assert.equal(parsed.operatorName, '跟单甲')
  assert.equal(parsed.actedAtText, '2026-11-27 16:30:00')
  assert.match(parsed.operationContent, /跟单确认生产单作废/)
  assert.match(parsed.operationContent, /客户取消订单/)
  assert.match(parsed.nextStep, /立即通知供应商停止生产/)
})

test('sendContractChangeNotification renders Feishu Card 2.0 with all fields, respects idempotency and test-record suppression', async (t) => {
  const sent: Array<Record<string, unknown>> = []
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input).includes('/auth/')) return Response.json({ code: 0, tenant_access_token: 'test-token', expire: 7200 })
    sent.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
    return Response.json({ code: 0, data: { message_id: 'om-contract-card' } })
  })
  const config = loadConfig({ NODE_ENV: 'test', FEISHU_APP_ID: 'test-app', FEISHU_APP_SECRET: 'test-secret', PUBLIC_BASE_URL: 'https://aibj.example' })
  let savedMessageId: string | null = null
  const notificationId = '11111111-1111-4111-8111-111111111111'
  const pool = {
    query: async (sql: string, params?: unknown[]) => {
      if (sql.includes('FROM notifications n')) {
        return {
          rows: [{
            test_record_delivery_allowed: true,
            id: notificationId,
            notification_type: 'contract.voided',
            title: '已下发供应商合同已作废',
            body: '变更前合同下发状态：已下发供应商\n变更后合同状态：已作废\n操作人：跟单甲\n操作时间（北京时间）：2026-11-27 16:30:00\n操作内容：跟单确认生产单作废，关联供应商合同状态由「已下发供应商」变更为「已作废」；作废原因：客户取消\n下一步：该合同作废前已下发供应商，请立即通知供应商停止生产或取消订单。',
            entity_type: 'supplier_contract',
            entity_id: 'contract-1',
            recipient_union_id: 'on-purchaser',
            action_url: 'https://aibj.example/supplier-contracts/rec-1',
            feishu_message_id: savedMessageId,
            feishu_image_key: 'img_existing',
            created_at: '2026-11-27T08:30:00.000Z',
            actor_name: '跟单甲',
            business_id: 'HT202611270001',
            feishu_record_id: 'rec-1',
            supplier_name: '广州番禺玉玛丽',
            quote_payload: { fields: { SKU: 'GHF774-18K-B', 材质: 'S925', 款式: '耳圈' } },
          }],
        }
      }
      if (sql.includes("feishu_status = 'sent'")) savedMessageId = String(params?.[1] ?? '')
      return { rows: [] }
    },
  } as unknown as Pool

  assert.equal(await sendContractChangeNotification(pool, config, notificationId), 'om-contract-card')
  assert.equal(await sendContractChangeNotification(pool, config, notificationId), 'om-contract-card')
  assert.equal(sent.length, 1)
  assert.equal(sent[0]!.receive_id, 'on-purchaser')
  assert.equal(sent[0]!.uuid, `aibj-cvd-${notificationId}`)
  const card = JSON.parse(String(sent[0]!.content)) as {
    header: { title: { content: string }; subtitle: { content: string }; template: string }
    body: { elements: Array<Record<string, unknown>> }
  }
  assert.equal(card.header.title.content, '已下发供应商合同已作废')
  assert.equal(card.header.subtitle.content, '尚达 PCM · 合同下单')
  assert.equal(card.header.template, 'red')
  const serialized = JSON.stringify(card)
  assert.match(serialized, /GHF774-18K-B/)
  assert.match(serialized, /广州番禺玉玛丽/)
  assert.match(serialized, /变更前合同下发状态\\n已下发供应商/)
  assert.match(serialized, /变更后合同状态\\n已作废/)
  assert.match(serialized, /操作人\\n跟单甲/)
  assert.match(serialized, /操作时间（北京时间）\\n2026-11-27 16:30:00/)
  assert.match(serialized, /客户取消/)
  assert.match(serialized, /HT202611270001/)

  // Suppressed test record must not send to Feishu.
  const suppressedQueries: string[] = []
  const suppressedPool = {
    query: async (sql: string) => {
      suppressedQueries.push(sql)
      if (sql.includes('FROM notifications n')) {
        return {
          rows: [{
            test_record_delivery_allowed: false,
            id: notificationId,
            notification_type: 'contract.status_changed',
            title: '合同工费审核已撤回',
            body: '变更前合同下发状态：未下发供应商',
            recipient_union_id: 'on-other-purchaser',
            feishu_message_id: null,
            created_at: '2026-11-27T08:30:00.000Z',
          }],
        }
      }
      return { rows: [] }
    },
  } as unknown as Pool
  assert.equal(await sendContractChangeNotification(suppressedPool, config, notificationId), null)
  assert.equal(sent.length, 1)
  assert.equal(suppressedQueries.some((sql) => sql.includes("feishu_status = 'not_applicable'")), true)
})

test('notifyLaborContractStatusChange falls back to labor entity if no contract row exists yet', async () => {
  const pool = mockNotifyPool({ contractId: null })
  const ids = await notifyLaborContractStatusChange(pool, webConfig, {
    action: 'withdraw_approval',
    beforeContractStatus: '未下发',
    afterContractStatus: '已撤回',
    operatorUnionId: 'on-boss',
    operatorName: '吴缺',
    actedAt: '2026-11-27T08:00:00.000Z',
    laborId: 'labor-legacy',
    productionQuoteId: 'pq-legacy',
    purchaserUnionId: 'on-purchaser',
    supplierName: '普通供应商',
  })
  assert.equal(ids.length, 1)
  const inserted = pool.calls.find((call) => call.sql.includes('INSERT INTO notifications'))
  assert.equal(inserted?.values?.[4], 'labor_fee_confirmation')
  assert.equal(inserted?.values?.[5], 'labor-legacy')
  assert.equal(inserted?.values?.[6], 'https://aibj.example/labor-fee/labor-legacy')
})

test('HTTP routes enqueue purchaser Feishu notifications on withdraw_approval and confirm_void (and skip void request)', async (t) => {
  // 1. Labor action routes: withdraw_approval
  for (const scenario of [
    { action: 'withdraw_approval', role: 'boss', unionId: 'on-boss', name: '吴缺', expectedText: /老板撤回工费审核通过/ },
  ] as const) {
    const calls: Array<{ sql: string; values?: unknown[] }> = []
    let seq = 0
    const query = async (sql: string, values?: unknown[]) => {
      calls.push({ sql, values })
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: scenario.unionId, user_id: 'user-1', name: scenario.name, acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: scenario.role, workspace: 'labor' }] }
      if (sql.includes('FROM permission_policies p')) return { rows: [{ role_code: scenario.role, workspace: 'labor' }] }
      if (sql.includes('FROM labor_fee_confirmations l') && sql.includes('FOR UPDATE OF pq, l')) {
        return {
          rows: [{
            labor_status: '审核通过', labor_type: '原始工费', contract_status: '已下发',
            feishu_record_id: 'rec-http-1', production_record_id: 'po-rec-1', production_quote_id: 'pq-http-1',
            effective_quoter_union_id: 'on-quoter', purchaser_union_id: 'on-purchaser', supplier_name: '广州番禺玉玛丽',
            urgent_at: null, version: 3, payload: { fields: { SKU: 'GHF774-18K-B' } },
          }],
        }
      }
      if (sql.includes('FROM labor_fee_confirmations l')) {
        return {
          rows: [{
            id: 'labor-http-1', production_quote_id: 'pq-http-1', feishu_record_id: 'rec-http-1',
            production_record_id: 'po-rec-1', fields: { SKU: 'GHF774-18K-B' },
            supplier_name: '广州番禺玉玛丽', labor_type: '原始工费', labor_status: '审核通过', contract_status: '已下发',
            quoter_union_id: 'on-quoter', purchaser_union_id: 'on-purchaser',
          }],
        }
      }
      if (sql.includes('FROM supplier_contracts') && sql.includes('WHERE production_quote_id = $1')) return { rows: [{ id: 'contract-http-1' }] }
      if (sql.includes('INSERT INTO audit_logs')) return { rows: [{ id: 'audit-http-1' }] }
      if (sql.includes('INSERT INTO outbox_messages') || sql.includes('INSERT INTO notifications')) {
        seq += 1
        return { rows: [{ id: `id-${seq}` }] }
      }
      return { rows: [] }
    }
    const pool = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool
    const app = Fastify()
    await app.register(cookie)
    await registerLaborWorkspaceActionRoutes(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', PUBLIC_BASE_URL: 'https://aibj.example' }), pool)
    t.after(() => app.close())
    const response = await app.inject({
      method: 'POST',
      url: '/api/labor-fee-confirmations/rec-http-1/actions',
      headers: { cookie: 'test_session=test' },
      payload: { action: scenario.action, reason: '核对差异' },
    })
    assert.equal(response.statusCode, 200, response.body)
    const purchaserNotice = calls.find((item) => item.sql.includes('INSERT INTO notifications') && item.values?.[1] === 'contract.status_changed')
    assert.ok(purchaserNotice, `expected contract.status_changed for ${scenario.action}`)
    assert.equal(purchaserNotice.values?.[0], 'on-purchaser')
    const parsed = parseContractChangeBody(String(purchaserNotice.values?.[3]))
    assert.equal(parsed.beforeStatus, '已下发供应商')
    assert.equal(parsed.afterStatus, '撤回工费审核')
    assert.equal(parsed.operatorName, scenario.name)
    assert.match(parsed.operationContent, scenario.expectedText)
  }

  // 2. Production order workspace route: confirm_void triggers contract.voided, while void request does not
  for (const mode of ['confirm_void', 'void_request'] as const) {
    const calls: Array<{ sql: string; values?: unknown[] }> = []
    let seq = 0
    const isConfirm = mode === 'confirm_void'
    const query = async (sql: string, values?: unknown[]) => {
      calls.push({ sql, values })
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: isConfirm ? 'on-follower' : 'on-sales', user_id: 'user-po', name: isConfirm ? '跟单甲' : '业务甲', acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: isConfirm ? 'order_follower' : 'sales', workspace: 'production' }] }
      if (sql.includes('FROM permission_policies')) return { rows: [{ action_key: isConfirm ? 'production.confirm_void' : 'production.void' }] }
      if (sql.includes('FROM production_orders po') && sql.includes('FOR UPDATE OF po')) {
        return {
          rows: [{
            id: 'po-1', feishu_record_id: null, quote_id: null, quote_version: null, created_by: 'user-sales',
            create_method: 'manual', order_type: '样品', void_status: null, cad_result: '可生产',
            sample_result: null, remake_result: null, shipped: null,
            handler_union_id: 'on-follower', salesperson_union_id: 'on-sales',
            payload: { handlerId: 'on-follower' },
            workflow_status: isConfirm ? '待确认作废' : '待合同下单',
            design_salesperson: false,
          }],
        }
      }
      if (sql.includes('FROM production_orders po') && sql.includes('JOIN supplier_contracts c')) {
        return {
          rows: [{
            contract_id: 'contract-void-http', production_quote_id: 'pq-void-http', labor_id: 'labor-void-http',
            feishu_record_id: null, contract_status: '已下发', purchaser_union_id: 'on-purchaser',
            supplier_name: '广州番禺玉玛丽', void_confirmed_at: '2026-11-27T08:30:00.000Z',
            audit_id: 'audit-void-http', prior_void_reason: '客户停单',
          }],
        }
      }
      if (sql.includes('SELECT salesperson_union_id, handler_union_id')) {
        return {
          rows: [{
            salesperson_union_id: 'on-sales', order_type: '样品', handler_union_id: 'on-follower',
            payload_handler: null, quoter_union_id: null, purchaser_union_id: 'on-purchaser',
            skip_labor: 'false', workflow_status: isConfirm ? '已作废' : '待确认作废',
          }],
        }
      }
      if (sql.includes('INSERT INTO audit_logs') || sql.includes('INSERT INTO notifications') || sql.includes('INSERT INTO outbox_messages')) {
        seq += 1
        return { rows: [{ id: `po-id-${seq}` }] }
      }
      return { rows: [] }
    }
    const pool = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool
    const app = Fastify()
    await app.register(cookie)
    const multipart = (await import('@fastify/multipart')).default
    await app.register(multipart)
    const fs = await import('node:fs/promises')
    const os = await import('node:os')
    const path = await import('node:path')
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-void-http-'))
    t.after(() => fs.rm(tmpDir, { recursive: true, force: true }))
    await registerProductionWorkspaceRoutes(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', PUBLIC_BASE_URL: 'https://aibj.example', BUSINESS_DATA_DIR: tmpDir }), pool)
    t.after(() => app.close())
    const boundary = '----aibjTestBoundary'
    const multipartBody = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="payload"\r\n\r\n${JSON.stringify({ action: 'confirm_void' })}\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="confirmationImages"; filename="confirm.png"\r\nContent-Type: image/png\r\n\r\n`),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ])
    const response = await app.inject(isConfirm ? {
      method: 'POST',
      url: '/api/production-workspace/po-1/actions',
      headers: { cookie: 'test_session=test', 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: multipartBody,
    } : {
      method: 'POST',
      url: '/api/production-workspace/po-1/actions',
      headers: { cookie: 'test_session=test' },
      payload: { action: 'void', reason: '客户停单' },
    })
    assert.equal(response.statusCode, 200, response.body)
    const voidNotice = calls.find((item) => item.sql.includes('INSERT INTO notifications') && item.values?.[1] === 'contract.voided')
    if (isConfirm) {
      assert.ok(voidNotice, 'confirm_void must enqueue contract.voided for purchaser')
      assert.equal(voidNotice.values?.[0], 'on-purchaser')
      const parsed = parseContractChangeBody(String(voidNotice.values?.[3]))
      assert.equal(parsed.beforeStatus, '已下发供应商')
      assert.equal(parsed.afterStatus, '已作废')
      assert.equal(parsed.operatorName, '跟单甲')
      assert.match(parsed.operationContent, /客户停单/)
    } else {
      assert.equal(voidNotice, undefined, 'void request (待确认作废) must not emit contract.voided yet')
    }
  }
})
