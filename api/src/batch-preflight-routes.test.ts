import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerBatchPreflightRoutes, runBatchPreflight, type BatchPreflightResponse } from './batch-preflight-routes.js'

const config = loadConfig({
  NODE_ENV: 'test',
  AUTH_SESSION_COOKIE: 'test_session',
  PRODUCTION_WORKSPACE_TEST_ONLY: 'false',
})

type SessionUser = Parameters<typeof runBatchPreflight>[2]

function sessionOf(unionId: string, name: string): SessionUser {
  return {
    userId: `user-${unionId}`,
    unionId,
    name,
    enName: null,
    email: null,
    avatarUrl: null,
    actingAsRole: null,
    grayEnabled: false,
  } as SessionUser
}

function mockPool(options: {
  roles: string[]
  handlers: (sql: string, params?: unknown[]) => { rows: unknown[] } | undefined
}): Pool {
  return {
    async query(sql: string, params?: unknown[]) {
      if (sql.includes('FROM auth_sessions')) {
        return {
          rows: [{
            user_id: 'user-on-actor',
            feishu_union_id: 'on-actor',
            name: '测试人',
            en_name: null,
            email: null,
            avatar_url: null,
            acting_as_role: null,
            gray_enabled: false,
          }],
        }
      }
      if (sql.includes('FROM role_assignments') && sql.includes('JOIN roles') && !sql.includes('quoter')) {
        return { rows: options.roles.map((code) => ({ code, name: code })) }
      }
      if (sql.includes('FROM permission_policies') || sql.includes('FROM role_permission')) {
        return { rows: [] }
      }
      const custom = options.handlers(sql, params)
      if (custom) return custom
      return { rows: [] }
    },
  } as unknown as Pool
}

test('batch-preflight route enforces auth (401) and schema validation (400)', async () => {
  const app = Fastify()
  await app.register(cookie)
  const pool = mockPool({ roles: ['purchaser'], handlers: () => undefined })
  await registerBatchPreflightRoutes(app, config, pool)

  const unauth = await app.inject({
    method: 'POST',
    url: '/api/batch-preflight',
    payload: { action: 'contract.export', ids: ['c1'] },
  })
  assert.equal(unauth.statusCode, 401)

  const badAction = await app.inject({
    method: 'POST',
    url: '/api/batch-preflight',
    cookies: { test_session: 'ok' },
    payload: { action: 'invalid.action', ids: ['c1'] },
  })
  assert.equal(badAction.statusCode, 400)

  const emptyIds = await app.inject({
    method: 'POST',
    url: '/api/batch-preflight',
    cookies: { test_session: 'ok' },
    payload: { action: 'contract.export', ids: [] },
  })
  assert.equal(emptyIds.statusCode, 400)

  await app.close()
})

test('contract.export preflight splits eligible, status-denied, missing-supplier and unauthorized records', async () => {
  const pool = mockPool({
    roles: ['purchaser'],
    handlers(sql) {
      if (sql.includes('FROM supplier_contracts c')) {
        return {
          rows: [
            {
              id: 'c-ok',
              business_id: 'HT001',
              production_quote_id: 'pq-1',
              feishu_record_id: null,
              labor_status: '审核通过',
              contract_status: '未下发',
              supplier_name: '广州金艺',
              purchaser_union_id: 'on-buyer',
              fields: { SKU: 'SKU-OK' },
            },
            {
              id: 'c-issued',
              business_id: 'HT002',
              production_quote_id: 'pq-2',
              feishu_record_id: null,
              labor_status: '审核通过',
              contract_status: '已下发',
              supplier_name: '广州金艺',
              purchaser_union_id: 'on-buyer',
              fields: { SKU: 'SKU-ISSUED' },
            },
            {
              id: 'c-nosup',
              business_id: 'HT003',
              production_quote_id: 'pq-3',
              feishu_record_id: null,
              labor_status: '审核通过',
              contract_status: '已变更',
              supplier_name: '未知工厂',
              purchaser_union_id: 'on-buyer',
              fields: { SKU: 'SKU-NOSUP' },
            },
          ],
        }
      }
      if (sql.includes('FROM reference_records')) {
        return {
          rows: [{
            payload: { fields: { 供应商名称: '广州金艺', 采购员: 'on-buyer', 货期: '15' } },
            purchaser_union_id: 'on-buyer',
            purchaser_name: '采购甲',
            purchaser_avatar_url: null,
          }],
        }
      }
      if (sql.includes('SELECT feishu_union_id, name FROM users')) {
        return { rows: [{ feishu_union_id: 'on-buyer', name: '采购甲' }] }
      }
      return undefined
    },
  })

  const res = await runBatchPreflight(pool, config, sessionOf('on-buyer', '采购甲'), 'contract.export', [
    'c-ok',
    'c-issued',
    'c-nosup',
    'c-unauth',
  ])
  assert.equal(res.status, 200)
  const body = res.body as BatchPreflightResponse
  assert.equal(body.total, 4)
  assert.deepEqual(body.eligible, [{ id: 'c-ok', businessNo: 'HT001', sku: 'SKU-OK' }])
  assert.equal(body.ineligible.length, 3)
  assert.match(body.ineligible[0]!.reason, /重复下发/)
  assert.equal(body.ineligible[0]!.ownerName, '采购甲')
  assert.match(body.ineligible[1]!.reason, /供应商花名册/)
  assert.equal(body.ineligible[2]!.id, 'c-unauth')
  assert.equal(body.ineligible[2]!.sku, '')
  assert.match(body.ineligible[2]!.reason, /无下发权限/)

  // Forbidden for sales
  const forbiddenPool = mockPool({ roles: ['sales'], handlers: () => undefined })
  const forbidden = await runBatchPreflight(forbiddenPool, config, sessionOf('on-sales', '业务'), 'contract.export', ['c-ok'])
  assert.equal(forbidden.status, 403)
})

test('production.update_labor preflight uses production identifiers and checks all selected orders', async () => {
  const pool = mockPool({
    roles: ['order_follower'],
    handlers(sql) {
      if (sql.includes('SELECT c.id AS contract_id')) {
        return {
          rows: [
            {
              contract_id: 'c-ok',
              production_order_id: 'po-ok',
              business_id: 'SC101',
              sku: 'SKU-1',
              contract_status: '已下发',
              quote_contract_status: '已下发',
              production_quote_id: 'pq-1',
              quote_feishu_record_id: null,
              labor_status: '审核通过',
              labor_id: 'l-1',
              purchaser_union_id: 'on-buyer',
              purchaser_name: '采购甲',
              quote_payload: { fields: { SKU: 'SKU-1' } },
              production_order_workflow_status: '待提交样品图',
              production_order_void_status: null,
              production_order_close_status: null,
              skip_labor_confirmation: false,
            },
            {
              contract_id: 'c-skip',
              production_order_id: 'po-skip',
              business_id: 'SC102',
              contract_status: '已下发',
              quote_contract_status: '已下发',
              production_quote_id: 'pq-2',
              quote_feishu_record_id: null,
              labor_status: '审核通过',
              labor_id: null,
              purchaser_union_id: 'on-buyer',
              purchaser_name: '采购甲',
              quote_payload: { fields: { SKU: 'SKU-2' } },
              production_order_workflow_status: '待提交样品图',
              production_order_void_status: null,
              production_order_close_status: null,
              skip_labor_confirmation: true,
            },
            {
              contract_id: 'c-close',
              production_order_id: 'po-close',
              business_id: 'SC103',
              contract_status: '已撤回',
              quote_contract_status: '已下发',
              production_quote_id: 'pq-3',
              quote_feishu_record_id: null,
              labor_status: '审核通过',
              labor_id: 'l-3',
              purchaser_union_id: 'on-buyer',
              purchaser_name: '采购甲',
              quote_payload: { fields: { SKU: 'SKU-3' } },
              production_order_workflow_status: '待提交样品图',
              production_order_void_status: null,
              production_order_close_status: '待审核',
              skip_labor_confirmation: false,
            },
            {
              contract_id: 'c-closed',
              production_order_id: 'po-closed',
              business_id: 'SC104',
              sku: 'SKU-4',
              contract_status: '已变更',
              labor_status: '审核通过',
              labor_id: 'l-4',
              quote_payload: { fields: { SKU: 'SKU-4' } },
              production_order_workflow_status: '已结单',
              production_order_close_status: '已通过',
            },
            {
              contract_id: 'c-void',
              production_order_id: 'po-void',
              business_id: 'SC105',
              contract_status: '已作废',
              labor_status: '审核通过',
              labor_id: 'l-5',
              production_order_workflow_status: '待确认作废',
            },
          ],
        }
      }
      return undefined
    },
  })

  const res = await runBatchPreflight(pool, config, sessionOf('on-follower', '跟单甲'), 'production.update_labor', [
    'po-ok',
    'po-skip',
    'po-close',
    'po-closed',
    'po-void',
    'c-ok',
  ])
  assert.equal(res.status, 200)
  const body = res.body as BatchPreflightResponse
  assert.deepEqual(body.eligible, [
    { id: 'po-ok', businessNo: 'SC101', sku: 'SKU-1' },
    { id: 'po-closed', businessNo: 'SC104', sku: 'SKU-4' },
  ])
  assert.deepEqual(body.ineligible.map((item) => item.id), ['po-skip', 'po-close', 'po-void', 'c-ok'])
  assert.match(body.ineligible[0]!.reason, /工费/)
  assert.match(body.ineligible[1]!.reason, /结单申请/)
  assert.match(body.ineligible[2]!.reason, /作废/)
  assert.equal(body.ineligible[3]!.sku, '')
})

test('contract.return preflight enforces follower ownership without leaking foreign contract SKU', async () => {
  const pool = mockPool({
    roles: ['order_follower'],
    handlers(sql) {
      if (sql.includes('SELECT c.id AS contract_id')) {
        return {
          rows: [
            {
              contract_id: 'c-mine',
              business_id: 'HT201',
              contract_status: '未下发',
              quote_contract_status: '未下发',
              production_quote_id: 'pq-1',
              quote_feishu_record_id: null,
              quote_payload: { fields: { SKU: 'SKU-MINE' } },
              production_order_id: 'po-1',
              production_order_payload: { handlerId: 'on-f1' },
              production_order_workflow_status: '待合同下单',
              production_order_void_status: null,
              production_order_close_status: null,
              production_order_handler_union_id: 'on-f1',
              follower_name: '跟单甲',
            },
            {
              contract_id: 'c-other',
              business_id: 'HT202',
              contract_status: '未下发',
              quote_contract_status: '未下发',
              production_quote_id: 'pq-2',
              quote_feishu_record_id: null,
              quote_payload: { fields: { SKU: 'SECRET-SKU' } },
              production_order_id: 'po-2',
              production_order_payload: { handlerId: 'on-f2' },
              production_order_workflow_status: '待合同下单',
              production_order_void_status: null,
              production_order_close_status: null,
              production_order_handler_union_id: 'on-f2',
              follower_name: '跟单乙',
            },
            {
              contract_id: 'c-void',
              business_id: 'HT203',
              contract_status: '已作废',
              quote_contract_status: '已作废',
              production_quote_id: 'pq-3',
              quote_feishu_record_id: null,
              quote_payload: { fields: { SKU: 'SKU-VOID' } },
              production_order_id: 'po-3',
              production_order_payload: { handlerId: 'on-f1' },
              production_order_workflow_status: '已作废',
              production_order_void_status: '作废',
              production_order_close_status: null,
              production_order_handler_union_id: 'on-f1',
              follower_name: '跟单甲',
            },
          ],
        }
      }
      return undefined
    },
  })

  const res = await runBatchPreflight(pool, config, sessionOf('on-f1', '跟单甲'), 'contract.return', [
    'c-mine',
    'c-other',
    'c-void',
  ])
  assert.equal(res.status, 200)
  const body = res.body as BatchPreflightResponse
  assert.deepEqual(body.eligible, [{ id: 'c-mine', businessNo: 'HT201', sku: 'SKU-MINE' }])
  assert.equal(body.ineligible.length, 2)
  assert.equal(body.ineligible[0]!.sku, '')
  assert.equal(body.ineligible[0]!.businessNo, 'c-other')
  assert.match(body.ineligible[0]!.reason, /不属于当前跟单员/)
  assert.match(body.ineligible[1]!.reason, /已作废/)
})

test('production.confirm_supplier preflight checks workflow step, follower fields, final images, supplier and quoter', async () => {
  const pool = mockPool({
    roles: ['order_follower'],
    handlers(sql) {
      if (sql.includes('FROM production_orders po')) {
        return {
          rows: [
            {
              id: 'po-ok',
              business_id: 'SC001',
              feishu_record_id: null,
              sku: 'B-SKU-1',
              quote_sku: null,
              create_method: 'manual',
              order_type: '大货',
              void_status: null,
              cad_result: '可生产',
              sample_result: null,
              remake_result: null,
              shipped: null,
              workflow_status: '待确认供应商',
              close_status: null,
              handler_union_id: 'on-f1',
              handler_name: '跟单甲',
              salesperson_union_id: 'on-s1',
              salesperson_name: '业务甲',
              material: 'S925',
              final_confirmation_from_cad: false,
              design_salesperson: false,
              contract_exported_at: null,
              contract_previously_issued: false,
              payload: {
                handlerId: 'on-f1',
                followerSku: 'F-SKU-1',
                followerRequirements: '电镀厚金',
                finalConfirmationImages: [{ asset_id: 'a-1', name: 'confirm.jpg', content_type: 'image/jpeg' }],
                supplier: '广州金艺',
                quoterUnionId: 'on-q1',
                skipLaborConfirmation: false,
                needsCadConfirmation: false,
              },
            },
            {
              id: 'po-missing-img',
              business_id: 'SC002',
              feishu_record_id: null,
              sku: 'B-SKU-2',
              quote_sku: null,
              create_method: 'manual',
              order_type: '大货',
              void_status: null,
              cad_result: '可生产',
              sample_result: null,
              remake_result: null,
              shipped: null,
              workflow_status: '待确认供应商',
              close_status: null,
              handler_union_id: 'on-f1',
              handler_name: '跟单甲',
              salesperson_union_id: 'on-s1',
              salesperson_name: '业务甲',
              material: 'S925',
              final_confirmation_from_cad: false,
              design_salesperson: false,
              contract_exported_at: null,
              contract_previously_issued: false,
              payload: {
                handlerId: 'on-f1',
                followerSku: 'F-SKU-2',
                followerRequirements: '电镀厚金',
                finalConfirmationImages: [],
                supplier: '广州金艺',
                quoterUnionId: 'on-q1',
                skipLaborConfirmation: false,
                needsCadConfirmation: false,
              },
            },
            {
              id: 'po-wrong-step',
              business_id: 'SC003',
              feishu_record_id: null,
              sku: 'B-SKU-3',
              quote_sku: null,
              create_method: 'manual',
              order_type: '大货',
              void_status: null,
              cad_result: null,
              sample_result: null,
              remake_result: null,
              shipped: null,
              workflow_status: '待提交CAD',
              close_status: null,
              handler_union_id: 'on-f1',
              handler_name: '跟单甲',
              salesperson_union_id: 'on-s1',
              salesperson_name: '业务甲',
              material: 'S925',
              final_confirmation_from_cad: false,
              design_salesperson: false,
              contract_exported_at: null,
              contract_previously_issued: false,
              payload: { handlerId: 'on-f1', needsCadConfirmation: true },
            },
          ],
        }
      }
      if (sql.includes('FROM reference_records')) {
        return {
          rows: [{
            payload: { fields: { 供应商名称: '广州金艺', 采购员: 'on-buyer', 货期: '15' } },
            purchaser_union_id: 'on-buyer',
            purchaser_name: '采购甲',
            purchaser_avatar_url: null,
          }],
        }
      }
      if (sql.includes("r.code = 'quoter'")) {
        return { rows: [{ feishu_union_id: 'on-q1' }] }
      }
      return undefined
    },
  })

  const res = await runBatchPreflight(pool, config, sessionOf('on-f1', '跟单甲'), 'production.confirm_supplier', [
    'po-ok',
    'po-missing-img',
    'po-wrong-step',
  ])
  assert.equal(res.status, 200)
  const body = res.body as BatchPreflightResponse
  assert.deepEqual(body.eligible, [{ id: 'po-ok', businessNo: 'SC001', sku: 'F-SKU-1' }])
  assert.equal(body.ineligible.length, 2)
  assert.match(body.ineligible[0]!.reason, /缺少最终确认图片/)
  assert.match(body.ineligible[1]!.reason, /不在确认供应商环节/)
})

test('quote.submit and quote.urgent_submit preflight filter recognition, status and daily urgent quota', async () => {
  const quotesById: Record<string, Record<string, unknown>> = {
    'q-ok-1': {
      id: 'q-ok-1',
      business_id: 'BJ001',
      feishu_record_id: 'rec-q1',
      status: 'business_confirmation',
      owner_id: 'user-on-sales',
      salesperson_union_id: 'on-sales',
      salesperson_user_name: '业务甲',
      payload: { fields: { SKU: 'Q-SKU-1', 材质: 'S925', 款式: '戒指', 业务员: [{ id: 'on-sales', name: '业务甲' }] } },
      updated_at: new Date(),
    },
    'q-ok-2': {
      id: 'q-ok-2',
      business_id: 'BJ002',
      feishu_record_id: 'rec-q2',
      status: 'returned',
      owner_id: 'user-on-sales',
      salesperson_union_id: 'on-sales',
      salesperson_user_name: '业务甲',
      payload: { fields: { SKU: 'Q-SKU-2', 材质: 'S925', 款式: '耳环', 业务员: [{ id: 'on-sales', name: '业务甲' }] } },
      updated_at: new Date(),
    },
    'q-recognizing': {
      id: 'q-recognizing',
      business_id: 'BJ003',
      feishu_record_id: 'rec-q3',
      status: 'business_confirmation',
      owner_id: 'user-on-sales',
      salesperson_union_id: 'on-sales',
      salesperson_user_name: '业务甲',
      payload: { fields: { SKU: 'Q-SKU-3', 识别状态: '识别中', 业务员: [{ id: 'on-sales', name: '业务甲' }] } },
      updated_at: new Date(),
    },
    'q-approved': {
      id: 'q-approved',
      business_id: 'BJ004',
      feishu_record_id: 'rec-q4',
      status: 'approved',
      owner_id: 'user-on-sales',
      salesperson_union_id: 'on-sales',
      salesperson_user_name: '业务甲',
      payload: { fields: { SKU: 'Q-SKU-4', 业务员: [{ id: 'on-sales', name: '业务甲' }] } },
      updated_at: new Date(),
    },
  }
  const pool = mockPool({
    roles: ['sales'],
    handlers(sql, params) {
      if (sql.includes('FROM quotes q')) {
        const key = String(params?.[0] ?? '')
        const match = quotesById[key]
        return { rows: match ? [match] : [] }
      }
      if (sql.includes('FROM users u') && sql.includes('quoter')) {
        return { rows: [{ union_id: 'on-q1', name: '报价甲', avatar_url: null }] }
      }
      if (sql.includes('FROM quote_urgent_daily_usage')) {
        return { rows: [{ used_count: '1', used_on: '2026-12-08' }] }
      }
      return undefined
    },
  })

  // Normal submit: both q-ok-1 and q-ok-2 pass, recognizing and approved fail
  const normalRes = await runBatchPreflight(pool, config, sessionOf('on-sales', '业务甲'), 'quote.submit', [
    'q-ok-1',
    'q-ok-2',
    'q-recognizing',
    'q-approved',
  ])
  assert.equal(normalRes.status, 200)
  const normalBody = normalRes.body as BatchPreflightResponse
  assert.deepEqual(normalBody.eligible.map((item) => item.id), ['q-ok-1', 'q-ok-2'])
  assert.equal(normalBody.ineligible.length, 2)
  assert.match(normalBody.ineligible[0]!.reason, /识别仍在进行中/)
  assert.match(normalBody.ineligible[1]!.reason, /仅业务审核中或退回提交状态/)

  // Urgent submit with remaining=1: q-ok-1 passes, q-ok-2 exceeds remaining quota
  const urgentRes = await runBatchPreflight(pool, config, sessionOf('on-sales', '业务甲'), 'quote.urgent_submit', [
    'q-ok-1',
    'q-ok-2',
  ])
  assert.equal(urgentRes.status, 200)
  const urgentBody = urgentRes.body as BatchPreflightResponse
  assert.deepEqual(urgentBody.eligible.map((item) => item.id), ['q-ok-1'])
  assert.equal(urgentBody.ineligible.length, 1)
  assert.match(urgentBody.ineligible[0]!.reason, /剩余加急额度/)
})

test('quote.create_production preflight supports all-pass, partial, all-reject and sales-scope isolation', async () => {
  const quotesById: Record<string, Record<string, unknown>> = {
    'q-approved': {
      id: 'q-approved',
      business_id: 'BJ101',
      feishu_record_id: 'rec-101',
      status: 'approved',
      owner_id: 'user-on-sales',
      salesperson_union_id: 'on-sales',
      salesperson_user_name: '业务甲',
      payload: { fields: { SKU: 'OK-SKU', 业务员: [{ id: 'on-sales', name: '业务甲' }] } },
      updated_at: new Date(),
    },
    'q-draft': {
      id: 'q-draft',
      business_id: 'BJ102',
      feishu_record_id: 'rec-102',
      status: 'business_confirmation',
      owner_id: 'user-on-sales',
      salesperson_union_id: 'on-sales',
      salesperson_user_name: '业务甲',
      payload: { fields: { SKU: 'DRAFT-SKU', 业务员: [{ id: 'on-sales', name: '业务甲' }] } },
      updated_at: new Date(),
    },
    'q-other-sales': {
      id: 'q-other-sales',
      business_id: 'BJ103',
      feishu_record_id: 'rec-103',
      status: 'approved',
      owner_id: 'user-on-other',
      salesperson_union_id: 'on-other',
      salesperson_user_name: '业务乙',
      payload: { fields: { SKU: 'OTHER-SKU', 业务员: [{ id: 'on-other', name: '业务乙' }] } },
      updated_at: new Date(),
    },
  }
  const pool = mockPool({
    roles: ['sales'],
    handlers(sql, params) {
      if (sql.includes('FROM quotes q')) {
        const key = String(params?.[0] ?? '')
        return { rows: quotesById[key] ? [quotesById[key]] : [] }
      }
      return undefined
    },
  })

  // All pass
  const allPass = await runBatchPreflight(pool, config, sessionOf('on-sales', '业务甲'), 'quote.create_production', ['q-approved'])
  assert.equal(allPass.status, 200)
  assert.equal((allPass.body as BatchPreflightResponse).ineligible.length, 0)
  assert.deepEqual((allPass.body as BatchPreflightResponse).eligible, [{ id: 'q-approved', businessNo: 'BJ101', sku: 'OK-SKU' }])

  // Partial pass + foreign quote rejected without leaking SKU
  const partial = await runBatchPreflight(pool, config, sessionOf('on-sales', '业务甲'), 'quote.create_production', [
    'q-approved',
    'q-draft',
    'q-other-sales',
  ])
  assert.equal(partial.status, 200)
  const partialBody = partial.body as BatchPreflightResponse
  assert.equal(partialBody.eligible.length, 1)
  assert.equal(partialBody.ineligible.length, 2)
  assert.match(partialBody.ineligible[0]!.reason, /报价审核通过/)
  assert.equal(partialBody.ineligible[1]!.sku, '')
  assert.match(partialBody.ineligible[1]!.reason, /不属于当前业务员范围/)

  // All rejected
  const allReject = await runBatchPreflight(pool, config, sessionOf('on-sales', '业务甲'), 'quote.create_production', ['q-draft'])
  assert.equal(allReject.status, 200)
  assert.equal((allReject.body as BatchPreflightResponse).eligible.length, 0)
  assert.equal((allReject.body as BatchPreflightResponse).ineligible.length, 1)
})
