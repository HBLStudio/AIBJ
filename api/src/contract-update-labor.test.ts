import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { contractUpdateLaborDenial } from '../../shared/contract-export-access.js'
import { ContractUpdateLaborError, initiateContractUpdateLabor, registerContractUpdateLaborRoutes } from './contract-update-labor.js'
import { registerLaborWorkspaceActionRoutes } from './labor-workspace-action-routes.js'

type Query = { sql: string; params?: unknown[] }

function contractRow(overrides?: Record<string, unknown>) {
  return {
    contract_id: 'c1',
    business_id: 'HT202612080001',
    contract_status: '已下发',
    quote_contract_status: '已下发',
    contract_feishu_record_id: null,
    production_quote_id: 'pq1',
    labor_type: '原始工费',
    labor_status: '审核通过',
    labor_id: 'l1',
    labor_version: 2,
    labor_business_id: 'GF202612080001',
    labor_feishu_record_id: null,
    production_record_id: 'po1',
    production_order_id: 'po1',
    production_order_payload: { handlerId: 'on-follower' },
    production_order_workflow_status: '待提交样品图',
    production_order_void_status: null,
    production_order_close_status: null,
    purchaser_union_id: 'on-buyer',
    effective_quoter_union_id: 'on-quoter',
    supplier_name: '测试供应商',
    quote_feishu_record_id: null,
    quote_payload: { fields: { 报价专属: 'quote' } },
    contract_payload: { fields: { 合同专属: 'contract' } },
    skip_labor_confirmation: false,
    ...overrides,
  }
}

function fakePool(rows: Array<Record<string, unknown>>) {
  const queries: Query[] = []
  let auditSequence = 0
  const client = {
    async query(sql: string, params?: unknown[]) {
      queries.push({ sql, params })
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] }
      if (sql.includes('SELECT c.id AS contract_id')) return { rows }
      if (sql.startsWith('SELECT id FROM supplier_contracts')) return { rows: rows.map((row) => ({ id: row.contract_id })) }
      if (sql.startsWith('SELECT id FROM production_quotes')) return { rows: rows.map((row) => ({ id: row.production_quote_id })) }
      if (sql.startsWith('SELECT id FROM labor_fee_confirmations')) return { rows: rows.map((row) => ({ id: row.labor_id })) }
      if (sql.startsWith('SELECT id FROM production_orders')) return { rows: rows.map((row) => ({ id: row.production_order_id })) }
      if (sql.includes('INSERT INTO audit_logs')) {
        auditSequence += 1
        return { rows: [{ id: `audit-${auditSequence}` }] }
      }
      if (sql.includes('SELECT pq.feishu_record_id')) return { rows: [{ feishu_record_id: null }] }
      if (sql.includes('SELECT COALESCE(MAX(version), 0) + 1')) return { rows: [{ version: 1 }] }
      if (sql.includes('INSERT INTO notifications')) return { rows: [{ id: `notification-${queries.length}` }] }
      if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: `outbox-${queries.length}` }] }
      return { rows: [] }
    },
    release() {},
  }
  return { pool: { connect: async () => client, query: client.query } as unknown as Pool, queries }
}

const config = loadConfig({
  NODE_ENV: 'test',
  AUTH_SESSION_COOKIE: 'test_session',
  PUBLIC_BASE_URL: 'https://pcm.example',
  WEB_BASE_URL: 'http://127.0.0.1:5174',
})

test('contractUpdateLaborDenial checks labor link, void, withdrawn and approval status', () => {
  assert.equal(contractUpdateLaborDenial('审核通过', '未下发', true), null)
  assert.equal(contractUpdateLaborDenial('审核通过', '已下发', true), null)
  assert.equal(contractUpdateLaborDenial('审核通过', '已变更', true), null)
  assert.equal(contractUpdateLaborDenial('审核通过', '已变更已下发', true), null)
  assert.equal(contractUpdateLaborDenial('审核通过', '已撤回', true), 'contract_update_labor_status_forbidden')
  assert.equal(contractUpdateLaborDenial('报价处理', '未下发', true), 'contract_update_labor_status_forbidden')
  assert.equal(contractUpdateLaborDenial('审核通过', '已作废', true), 'contract_update_labor_not_allowed')
  assert.equal(contractUpdateLaborDenial('审核通过', '未下发', false), 'contract_update_labor_missing_labor')
})

test('purchaser initiates update_labor from contract workspace, returns to 报价处理, sets contract 已撤回, and notifies quoter', async () => {
  const row = contractRow()
  const { pool, queries } = fakePool([row])
  const result = await initiateContractUpdateLabor(pool, config, {
    recordIds: ['c1'],
    reason: '供应商反馈配件工费调整',
    actorUnionId: 'on-buyer',
    actorName: '采购甲',
    actorUserId: 'user-buyer',
    roles: new Set(['purchaser']),
  })
  assert.deepEqual(result.updated, [{
    recordId: 'c1',
    contractId: 'c1',
    laborId: 'l1',
    status: '报价处理',
    laborType: '更新工费',
    contractStatus: '已撤回',
  }])

  const loadQuery = queries.find(({ sql }) => sql.includes('SELECT c.id AS contract_id'))
  assert.match(loadQuery?.sql ?? '', /pq\.purchaser_union_id/)

  const quoteUpdate = queries.find(({ sql }) => sql.includes('UPDATE production_quotes'))
  assert.equal(quoteUpdate?.params?.[1], '报价处理')
  assert.equal(quoteUpdate?.params?.[2], '更新工费')
  assert.equal(quoteUpdate?.params?.[3], '已撤回')

  const laborUpdate = queries.find(({ sql }) => sql.includes('UPDATE labor_fee_confirmations'))
  assert.equal(laborUpdate?.params?.[1], '报价处理')

  const contractUpdate = queries.find(({ sql }) => sql.includes('UPDATE supplier_contracts'))
  assert.match(contractUpdate?.sql ?? '', /SET status = '已撤回'/)
  const contractFields = JSON.parse(String(contractUpdate?.params?.[1] ?? '{}')) as Record<string, unknown>
  assert.equal(contractFields.合同专属, 'contract')
  assert.equal(contractFields.合同状态, '已撤回')
  assert.equal(contractFields.合同导出时间, null)

  const orderUpdate = queries.find(({ sql }) => sql.includes('UPDATE production_orders') && sql.includes('SET workflow_status = $2'))
  assert.equal(orderUpdate?.params?.[1], '工费确认中')

  const audit = queries.find(({ sql }) => sql.includes('INSERT INTO audit_logs'))
  assert.match(audit?.sql ?? '', /'labor\.update_labor'/)
  assert.deepEqual(audit?.params?.[3], { status: '审核通过', laborType: '原始工费', contractStatus: '已下发' })
  assert.deepEqual(audit?.params?.[4], {
    status: '报价处理',
    laborType: '更新工费',
    contractStatus: '已撤回',
    reason: '供应商反馈配件工费调整',
    contractId: 'c1',
  })

  const comment = queries.find(({ sql }) => sql.includes('INSERT INTO labor_comments'))
  assert.equal(comment?.params?.[3], '供应商反馈配件工费调整')

  const notifications = queries.filter(({ sql }) => sql.includes('INSERT INTO notifications'))
  assert.equal(notifications.length, 1)
  assert.equal(notifications[0]?.params?.[0], 'on-quoter')
  assert.equal(notifications[0]?.params?.[1], 'labor.update_labor')
  assert.equal(notifications[0]?.params?.[6], 'https://pcm.example/labor-fee/GF202612080001')
  assert.match(String(notifications[0]?.params?.[3]), /采购员采购甲已从合同管理发起更新工费/)
  assert.match(String(notifications[0]?.params?.[3]), /供应商反馈配件工费调整/)

  assert.equal(queries.at(-1)?.sql, 'COMMIT')
})

test('super_admin initiating update_labor notifies both quoter and assigned purchaser', async () => {
  const row = contractRow()
  const { pool, queries } = fakePool([row])
  await initiateContractUpdateLabor(pool, config, {
    recordIds: ['c1'],
    actorUnionId: 'on-admin',
    actorName: '超管甲',
    actorUserId: 'user-admin',
    roles: new Set(['super_admin']),
  })
  const notifications = queries.filter(({ sql }) => sql.includes('INSERT INTO notifications'))
  assert.equal(notifications.length, 2)
  assert.deepEqual(notifications.map(({ params }) => params?.[0]).sort(), ['on-buyer', 'on-quoter'])
  assert.deepEqual(notifications.map(({ params }) => params?.[1]).sort(), ['contract.status_changed', 'labor.update_labor'])
})

test('rejects skipped-labor, withdrawn, voided, closed and close-pending contracts atomically', async () => {
  for (const [overrides, code] of [
    [{ labor_id: null }, 'contract_update_labor_missing_labor'],
    [{ skip_labor_confirmation: true }, 'contract_update_labor_missing_labor'],
    [{ contract_status: '已撤回', quote_contract_status: '已撤回' }, 'contract_update_labor_status_forbidden'],
    [{ labor_status: '报价处理' }, 'contract_update_labor_status_forbidden'],
    [{ production_order_workflow_status: '已结单' }, 'contract_update_labor_not_allowed'],
    [{ production_order_void_status: '作废' }, 'contract_update_labor_not_allowed'],
    [{ production_order_close_status: '待审核' }, 'contract_update_labor_close_pending'],
  ] as const) {
    const { pool, queries } = fakePool([contractRow(), contractRow({ contract_id: 'c2', production_quote_id: 'pq2', labor_id: 'l2', ...overrides })])
    await assert.rejects(
      () => initiateContractUpdateLabor(pool, config, {
        recordIds: ['c1', 'c2'],
        actorUnionId: 'on-buyer',
        actorName: '采购甲',
        actorUserId: 'user-buyer',
        roles: new Set(['purchaser']),
      }),
      (error: unknown) => error instanceof ContractUpdateLaborError && error.code === code,
    )
    assert.equal(queries.some(({ sql }) => sql.startsWith('UPDATE ')), false)
    assert.equal(queries.some(({ sql }) => sql.includes('INSERT INTO notifications')), false)
    assert.equal(queries.at(-1)?.sql, 'ROLLBACK')
  }
})

test('HTTP routes allow purchaser on /api/supplier-contracts/update-labor and block follower and labor workspace update_labor', async (t) => {
  const createApp = async (role: string, allowedActions: string[]) => {
    const row = contractRow()
    const query = async (sql: string, params?: unknown[]) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: `on-${role}`, user_id: `user-${role}`, name: role, acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) {
        const action = String(params?.[2] ?? '')
        if (!allowedActions.includes(action)) return { rows: [] }
        return { rows: [{ code: role, workspace: Array.isArray(params?.[1]) ? params?.[1]?.[0] : 'contract' }] }
      }
      if (sql.includes('SELECT c.id AS contract_id')) return { rows: [row] }
      if (sql.startsWith('SELECT id FROM ')) return { rows: [{ id: 'c1' }] }
      if (sql.includes('INSERT INTO audit_logs')) return { rows: [{ id: 'audit-1' }] }
      if (sql.includes('INSERT INTO notifications')) return { rows: [{ id: 'notice-1' }] }
      if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox-1' }] }
      if (sql.includes('SELECT COALESCE(MAX(version), 0) + 1')) return { rows: [{ version: 1 }] }
      if (sql.includes('FROM labor_fee_confirmations l')) {
        return { rows: [{ id: 'l1', production_quote_id: 'pq1', labor_status: '审核通过', quoter_union_id: 'on-quoter', fields: {} }] }
      }
      return { rows: [] }
    }
    const pool = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool
    const app = Fastify()
    await app.register(cookie)
    await registerContractUpdateLaborRoutes(app, config, pool)
    await registerLaborWorkspaceActionRoutes(app, config, pool)
    t.after(() => app.close())
    return app
  }

  const purchaserApp = await createApp('purchaser', ['workspace.access', 'contract.update_labor'])
  const ok = await purchaserApp.inject({
    method: 'POST',
    url: '/api/supplier-contracts/update-labor',
    headers: { cookie: 'test_session=s1' },
    payload: { recordIds: ['c1'], reason: '重新核价' },
  })
  assert.equal(ok.statusCode, 200, ok.body)
  assert.equal(ok.json().ok, true)

  const followerApp = await createApp('order_follower', ['workspace.access', 'contract.return_modification'])
  const followerDenied = await followerApp.inject({
    method: 'POST',
    url: '/api/supplier-contracts/update-labor',
    headers: { cookie: 'test_session=s2' },
    payload: { recordIds: ['c1'] },
  })
  assert.equal(followerDenied.statusCode, 403)
  assert.equal(followerDenied.json().error, 'contract_update_labor_forbidden')

  const quoterApp = await createApp('quoter', ['workspace.access', 'labor.update_labor'])
  const quoterLaborDenied = await quoterApp.inject({
    method: 'POST',
    url: '/api/labor-fee-confirmations/l1/actions',
    headers: { cookie: 'test_session=s3' },
    payload: { action: 'update_labor' },
  })
  assert.equal(quoterLaborDenied.statusCode, 403)
  assert.equal(quoterLaborDenied.json().error, 'labor_action_forbidden')
})
