import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { contractUpdateLaborDenial } from '../../shared/contract-export-access.js'
import { registerBatchPreflightRoutes } from './batch-preflight-routes.js'
import { registerContractReadRoutes } from './contract-read.js'
import { ContractUpdateLaborError, initiateContractUpdateLabor, registerContractUpdateLaborRoutes } from './contract-update-labor.js'
import { registerLaborListRoutes } from './labor-list-routes.js'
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
      if (sql.includes("SET workflow_status = '工费确认中'")) return { rows: [{ id: 'po1' }], rowCount: 1 }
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

test('contractUpdateLaborDenial rejects only void contracts', () => {
  for (const status of ['未下发', '已下发', '已变更', '已变更已下发', '已撤回', null]) {
    assert.equal(contractUpdateLaborDenial(status), null)
  }
  assert.equal(contractUpdateLaborDenial('已作废'), 'contract_update_labor_not_allowed')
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

  assert.equal(queries.some(({ sql }) => sql.includes('sample_result = NULL')), false)

  const audit = queries.find(({ sql }) => sql.includes("'labor.update_labor'") && sql.includes('INSERT INTO audit_logs'))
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

test('updates labor on an unissued closed contract without reopening production', async () => {
  const row = contractRow({ contract_status: '未下发', quote_contract_status: '未下发', production_order_workflow_status: '已结单' })
  const { pool, queries } = fakePool([row])
  const result = await initiateContractUpdateLabor(pool, config, {
    recordIds: ['c1'],
    actorUnionId: 'on-buyer',
    actorName: '采购甲',
    actorUserId: 'user-buyer',
    roles: new Set(['purchaser']),
  })
  assert.equal(result.updated[0]?.status, '报价处理')
  assert.equal(result.updated[0]?.contractStatus, '已撤回')
  assert.equal(queries.some(({ sql }) => sql.includes("SET workflow_status = '工费确认中'")), false)
  assert.ok(queries.some(({ sql, params }) => sql.includes('INSERT INTO notifications') && params?.[0] === 'on-quoter'))
  assert.equal(queries.at(-1)?.sql, 'COMMIT')
})

const isolatedUrl = process.env.AIBJ_TEST_MODE === '1' && process.env.NODE_ENV === 'test' ? process.env.DATABASE_URL : undefined

test('issued closed contract preserves production through labor reapproval', { skip: !isolatedUrl }, async (t) => {
  const databaseUrl = new URL(isolatedUrl!)
  assert.equal(databaseUrl.hostname, '127.0.0.1')
  assert.match(databaseUrl.pathname, /^\/aibj_ci_[0-9a-f]{16}$/)
  const pool = new Pool({ connectionString: isolatedUrl, statement_timeout: 7000 })
  const app = Fastify()
  t.after(async () => { await app.close(); await pool.end() })
  await app.register(cookie)
  await registerBatchPreflightRoutes(app, config, pool)
  await registerContractReadRoutes(app, config, pool)
  await registerContractUpdateLaborRoutes(app, config, pool)
  await registerLaborListRoutes(app, config, pool)
  await registerLaborWorkspaceActionRoutes(app, config, pool)

  const sessions = await Promise.all(['purchaser', 'quoter', 'boss'].map(async (role) => {
    const unionId = `closed-update-${role}`
    const session = randomUUID()
    const user = await pool.query<{ id: string }>('INSERT INTO users (name, feishu_union_id) VALUES ($1, $1) RETURNING id', [unionId])
    const userId = user.rows[0]!.id
    await pool.query('INSERT INTO role_assignments (user_id, role_id) SELECT $1, id FROM roles WHERE code = $2', [userId, role])
    await pool.query("INSERT INTO auth_sessions (id, union_id, name, expires_at) VALUES ($1, $2, $2, now() + interval '1 hour')", [session, unionId])
    return { userId, unionId, cookie: `${config.AUTH_SESSION_COOKIE}=${session}` }
  }))
  const [buyer, quoter, boss] = sessions as [typeof sessions[number], typeof sessions[number], typeof sessions[number]]
  const quoteId = randomUUID(), orderId = randomUUID(), sourceId = randomUUID(), laborId = randomUUID(), contractId = randomUUID()
  await pool.query("INSERT INTO quotes (id, owner_id, status, payload) VALUES ($1, $2, 'approved', '{}')", [quoteId, buyer.userId])
  await pool.query(`INSERT INTO production_orders (id, quote_id, quote_version, salesperson_union_id, handler_union_id,
    payload, order_type, workflow_status, close_status, close_reviewed_by_union_id, close_reviewed_at, close_review_note, sample_result, shipped)
    VALUES ($1, $2, 1, 'closed-update-sales', 'closed-update-follower', $3, '大货', '已结单', '已通过', $4, now(), '同意结单', '入库发货', '已发货')`,
  [orderId, quoteId, { workflowEntry: 'labor', samplePhotosSubmittedAt: '2026-11-01', sampleImages: [{ file_token: 'rec-original-image' }], fields: { 采购下单完成的时间: 1760000000000 } }, boss.unionId])
  await pool.query(`INSERT INTO production_quotes (id, source_base_token, source_table_id, production_order_id, status,
    labor_status, labor_type, contract_status, supplier_name, purchaser_union_id, effective_quoter_union_id, payload)
    VALUES ($1, 'closed-update', 'closed-update', $2, '审核通过', '审核通过', '原始工费', '已变更', '验收供应商', $3, $4, $5)`,
  [sourceId, orderId, buyer.unionId, quoter.unionId, { fields: { SKU: 'CLOSED-UPDATE-SKU', 合同状态: '已变更' } }])
  await pool.query("INSERT INTO labor_fee_confirmations (id, production_quote_id, status, owner_id) VALUES ($1, $2, '审核通过', $3)",
    [laborId, sourceId, quoter.userId])
  await pool.query("INSERT INTO supplier_contracts (id, production_quote_id, status, supplier_name) VALUES ($1, $2, '已变更', '验收供应商')", [contractId, sourceId])

  async function request(actor: typeof buyer, url: string, payload?: Record<string, unknown>) {
    const response = await app.inject({ method: payload ? 'POST' : 'GET', url, headers: { cookie: actor.cookie }, payload })
    assert.equal(response.statusCode, 200, `${url} ${response.body}`)
    return response.json()
  }
  const snapshotOrder = async () => (await pool.query('SELECT * FROM production_orders WHERE id = $1', [orderId])).rows[0]
  const originalOrder = await snapshotOrder()
  assert.equal((await request(buyer, `/api/supplier-contracts/${contractId}`)).canUpdateLabor, true)
  const preflight = await request(buyer, '/api/batch-preflight', { action: 'contract.update_labor', ids: [contractId] })
  assert.deepEqual(preflight.eligible.map((row: { id: string }) => row.id), [contractId])
  assert.deepEqual(preflight.ineligible, [])
  const updated = await request(buyer, '/api/supplier-contracts/update-labor', { recordIds: [contractId] })
  assert.equal(updated.updated[0].status, '报价处理')
  assert.equal(updated.updated[0].contractStatus, '已撤回')
  const notification = await pool.query("SELECT id FROM notifications WHERE recipient_union_id = $1 AND notification_type = 'labor.update_labor'", [quoter.unionId])
  assert.equal(notification.rowCount, 1)
  const preserved = await snapshotOrder()
  assert.equal(preserved.workflow_status, '已结单')
  assert.equal(preserved.sample_result, originalOrder.sample_result)
  assert.equal(preserved.shipped, originalOrder.shipped)
  assert.deepEqual(preserved.payload, originalOrder.payload)
  assert.equal(preserved.close_review_note, originalOrder.close_review_note)
  const pending = await request(buyer, '/api/batch-preflight', { action: 'contract.update_labor', ids: [contractId] })
  assert.equal(pending.eligible.length, 0)
  assert.equal((await request(buyer, `/api/supplier-contracts/${contractId}`)).canUpdateLabor, false)
  const duplicate = await app.inject({ method: 'POST', url: '/api/supplier-contracts/update-labor', headers: { cookie: buyer.cookie }, payload: { recordIds: [contractId] } })
  assert.equal(duplicate.statusCode, 409)
  const laborQueue = await request(quoter, '/api/labor-fee-confirmations')
  assert.ok(laborQueue.records.some((row: { id: string }) => row.id === laborId))
  const review = await request(quoter, `/api/labor-fee-confirmations/${laborId}/actions`, { action: 'submit_review' })
  assert.equal(review.status, '老板审核')
  const approval = await request(boss, `/api/labor-fee-confirmations/${laborId}/actions`, { action: 'approve' })
  assert.equal(approval.status, '审核通过')
  assert.equal(approval.contractStatus, '已变更')
  assert.equal((await snapshotOrder()).workflow_status, '已结单')
  const skippedOrderId = randomUUID(), skippedSourceId = randomUUID(), skippedContractId = randomUUID()
  await pool.query(`INSERT INTO production_orders (id, quote_id, quote_version, salesperson_union_id, handler_union_id,
    payload, order_type, workflow_status, close_status)
    VALUES ($1, $2, 1, 'closed-update-sales', 'closed-update-follower', $3, '大货', '待合同下单', '待审核')`,
  [skippedOrderId, quoteId, { workflowEntry: 'labor', skipLaborConfirmation: true, quoterUnionId: quoter.unionId }])
  await pool.query(`INSERT INTO production_quotes (id, source_base_token, source_table_id, production_order_id, status,
    labor_status, labor_type, contract_status, supplier_name, purchaser_union_id, payload)
    VALUES ($1, 'closed-update', 'closed-update', $2, '审核通过', '审核通过', '原始工费', '未下发', '验收供应商', $3, $4)`,
  [skippedSourceId, skippedOrderId, buyer.unionId, { fields: { SKU: 'SKIPPED-UPDATE-SKU' } }])
  await pool.query("INSERT INTO supplier_contracts (id, production_quote_id, status, supplier_name, final_amount) VALUES ($1, $2, '未下发', '验收供应商', 0)", [skippedContractId, skippedSourceId])
  assert.equal((await request(buyer, `/api/supplier-contracts/${skippedContractId}`)).canUpdateLabor, false)
  const skipped = await app.inject({ method: 'POST', url: '/api/supplier-contracts/update-labor', headers: { cookie: buyer.cookie }, payload: { recordIds: [skippedContractId] } })
  assert.equal(skipped.statusCode, 409)

})

test('rejects a batch containing a void contract atomically', async () => {
    const { pool, queries } = fakePool([contractRow(), contractRow({ contract_id: 'c2', production_quote_id: 'pq2', labor_id: 'l2', contract_status: '已作废' })])
    await assert.rejects(
      () => initiateContractUpdateLabor(pool, config, {
        recordIds: ['c1', 'c2'],
        actorUnionId: 'on-buyer',
        actorName: '采购甲',
        actorUserId: 'user-buyer',
        roles: new Set(['purchaser']),
      }),
      (error: unknown) => error instanceof ContractUpdateLaborError && error.code === 'contract_update_labor_not_allowed',
    )
    assert.equal(queries.some(({ sql }) => sql.startsWith('UPDATE ')), false)
    assert.equal(queries.some(({ sql }) => sql.includes('INSERT INTO notifications')), false)
    assert.equal(queries.at(-1)?.sql, 'ROLLBACK')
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
