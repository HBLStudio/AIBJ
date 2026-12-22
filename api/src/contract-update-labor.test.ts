import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { LEGACY_LABOR_SOURCE_BASE_TOKEN, LEGACY_LABOR_SOURCE_TABLE_ID } from '../../shared/legacy-labor-import.js'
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

function fakePool(rows: Array<Record<string, unknown>>, role = 'order_follower') {
  const queries: Query[] = []
  let auditSequence = 0
  const client = {
    async query(sql: string, params?: unknown[]) {
      queries.push({ sql, params })
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: role, workspace: 'production' }] }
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
  PRODUCTION_WORKSPACE_TEST_ONLY: 'false',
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

const followerInput = { actorUnionId: 'on-follower', actorName: '跟单甲', actorUserId: 'user-follower' }

test('assigned follower submits update_labor from production, notifying quoter and purchaser', async () => {
  const row = contractRow()
  const { pool, queries } = fakePool([row])
  const result = await initiateContractUpdateLabor(pool, config, {
    recordIds: ['po1'],
    reason: '供应商反馈配件工费调整',
    ...followerInput,
  })
  assert.deepEqual(result.updated, [{
    recordId: 'po1',
    contractId: 'c1',
    laborId: 'l1',
    status: '报价处理',
    laborType: '更新工费',
    contractStatus: '已撤回',
  }])

  const loadQuery = queries.find(({ sql }) => sql.includes('SELECT c.id AS contract_id'))
  assert.match(loadQuery?.sql ?? '', /po\.handler_union_id/)
  assert.deepEqual(loadQuery?.params, [['po1'], 'on-follower'])
  assert.ok(queries.some(({ sql, params }) => sql.includes('SET workflow_status = $2') && params?.[1] === '工费确认中'))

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
  assert.equal(notifications.length, 2)
  assert.equal(notifications[1]?.params?.[0], 'on-buyer')
  assert.equal(notifications[1]?.params?.[1], 'contract.status_changed')
  assert.match(String(notifications[1]?.params?.[3]), /跟单员在生产工作台提交更新工费/)
  assert.equal(notifications[0]?.params?.[0], 'on-quoter')
  assert.equal(notifications[0]?.params?.[1], 'labor.update_labor')
  assert.equal(notifications[0]?.params?.[6], 'https://pcm.example/labor-fee/GF202612080001')
  assert.match(String(notifications[0]?.params?.[3]), /跟单员跟单甲已在生产工作台提交更新工费/)
  assert.match(String(notifications[0]?.params?.[3]), /供应商反馈配件工费调整/)

  assert.equal(queries.at(-1)?.sql, 'COMMIT')
})

test('other roles cannot substitute for the assigned follower', async () => {
  for (const role of ['purchaser', 'quoter', 'super_admin', 'workspace_editor', 'design_dev']) {
    const { pool, queries } = fakePool([contractRow()], role)
    await assert.rejects(initiateContractUpdateLabor(pool, config, { recordIds: ['po1'], ...followerInput }),
      { code: 'contract_update_labor_forbidden' })
    assert.equal(queries.some(({ sql }) => sql === 'BEGIN'), false)
  }
})

test('ambiguous contract, mismatched contract id, and skipped labor cannot be submitted', async () => {
  for (const rows of [[contractRow(), contractRow({ contract_id: 'other' })], [contractRow({ production_order_id: 'other' })],
    [contractRow({ production_order_payload: { skipLaborConfirmation: true } })]]) {
    const { pool, queries } = fakePool(rows)
    await assert.rejects(initiateContractUpdateLabor(pool, config, { recordIds: ['po1'], ...followerInput }),
      (error: unknown) => error instanceof ContractUpdateLaborError && error.status === 409)
    assert.equal(queries.some(({ sql }) => sql.startsWith('UPDATE ') || sql.includes('INSERT INTO')), false)
    assert.equal(queries.at(-1)?.sql, 'ROLLBACK')
  }
})

test('updates labor on an unissued closed contract without reopening production', async () => {
  const row = contractRow({ contract_status: '未下发', quote_contract_status: '未下发', production_order_workflow_status: '已结单' })
  const { pool, queries } = fakePool([row])
  const result = await initiateContractUpdateLabor(pool, config, {
    recordIds: ['po1'],
    ...followerInput,
  })
  assert.equal(result.updated[0]?.status, '报价处理')
  assert.equal(result.updated[0]?.contractStatus, '已撤回')
  assert.equal(queries.some(({ sql }) => sql.includes('UPDATE production_orders')), false)
  assert.ok(queries.some(({ sql, params }) => sql.includes('INSERT INTO notifications') && params?.[0] === 'on-quoter'))
  assert.equal(queries.at(-1)?.sql, 'COMMIT')
})

const isolatedUrl = process.env.AIBJ_TEST_MODE === '1' && process.env.NODE_ENV === 'test' ? process.env.DATABASE_URL : undefined

test('historical labor updates locally while the Bitable view filters by its saved source', { skip: !isolatedUrl }, async (t) => {
  const target = new URL(isolatedUrl!)
  assert.equal(target.hostname, '127.0.0.1')
  assert.ok(target.pathname.startsWith('/aibj_ci_'))
  assert.match(target.pathname, /[0-9a-f]{16}$/)
  const pool = new Pool({ connectionString: isolatedUrl, statement_timeout: 7000 })
  const app = Fastify()
  t.after(async () => { await app.close(); await pool.end() })
  await app.register(cookie)
  await registerLaborListRoutes(app, config, pool)
  await registerLaborWorkspaceActionRoutes(app, config, pool)

  async function createActor(role: string) {
    const unionId = 'import-test-' + randomUUID()
    const sessionId = randomUUID()
    const user = await pool.query<{ id: string }>('INSERT INTO users (name, feishu_union_id) VALUES ($1, $1) RETURNING id', [unionId])
    const userId = user.rows[0]!.id
    await pool.query('INSERT INTO role_assignments (user_id, role_id) SELECT $1, id FROM roles WHERE code = $2', [userId, role])
    await pool.query("INSERT INTO auth_sessions (id, union_id, name, expires_at) VALUES ($1, $2, $2, now() + interval '1 hour')", [sessionId, unionId])
    return { userId, unionId, cookie: 'test_session=' + sessionId }
  }
  const quoter = await createActor('quoter')
  const foreignQuoter = await createActor('quoter')
  const boss = await createActor('boss')

  const sku = 'LABOR-ORIGIN-' + randomUUID()
  async function seed(base: string, table: string, recordId: string, source: Record<string, string>, status: string, legacyId?: string) {
    const quoteId = randomUUID(), laborId = randomUUID(), contractId = randomUUID()
    await pool.query(
      'INSERT INTO production_quotes (id, source_base_token, source_table_id, feishu_record_id, status, labor_status, ' +
        'labor_type, contract_status, effective_quoter_union_id, payload, sync_status) ' +
        "VALUES ($1, $2, $3, $4, $5, $5, '原始工费', '已下发', $6, $7, 'synced')",
      [quoteId, base, table, recordId, status, quoter.unionId, { source, fields: { SKU: sku, 合同状态: '已下发' } }],
    )
    await pool.query(
      "INSERT INTO labor_fee_confirmations (id, production_quote_id, status, owner_id, legacy_labor_id, sync_status) " +
        "VALUES ($1, $2, $3, $4, $5, 'synced')",
      [laborId, quoteId, status, quoter.userId, legacyId],
    )
    if (status === '审核通过') await pool.query(
      "INSERT INTO supplier_contracts (id, production_quote_id, status, supplier_name, sync_status) " +
        "VALUES ($1, $2, '已下发', '隔离测试供应商', 'synced')",
      [contractId, quoteId],
    )
    return { quoteId, laborId, contractId }
  }
  const legacyId = 'rec-legacy-' + randomUUID()
  const legacy = await seed(LEGACY_LABOR_SOURCE_BASE_TOKEN + ':' + legacyId, LEGACY_LABOR_SOURCE_TABLE_ID,
    '', { origin: 'legacy_labor_import', legacy_record_id: legacyId }, '审核通过', legacyId)
  const external = await seed('isolated-bitable', 'isolated-bitable', 'rec-' + randomUUID(), {}, '审核通过')
  const pending = await seed('isolated-pending', 'isolated-pending', '', { increase_sync_target: 'feishu' }, '报价处理')

  async function list(params = '') {
    const response = await app.inject({ url: '/api/labor-fee-confirmations?query=' + encodeURIComponent(sku) + params, headers: { cookie: quoter.cookie } })
    assert.equal(response.statusCode, 200, response.body)
    return response.json()
  }
  const ids = (data: { records: { id: string }[] }) => data.records.map(row => row.id).sort()
  const bitable = await list('&category=bitable')
  assert.deepEqual(ids(bitable), [external.laborId, pending.laborId].sort())
  assert.equal(bitable.summary.byCategory.bitable, 2)
  assert.deepEqual(bitable.summary.byStatus, { 审核通过: 1, 报价处理: 1 })
  assert.deepEqual(ids(await list('&category=bitable&status=' + encodeURIComponent('审核通过'))), [external.laborId])
  assert.deepEqual((await list('&category=bitable&idsOnly=1')).ids.sort(), ids(bitable))
  const historical = await list('&category=legacy')
  assert.deepEqual(ids(historical), [legacy.laborId])
  assert.equal(historical.canUpdateLabor, true)

  const submit = (actor = quoter, recordIds = [legacy.laborId]) => app.inject({
    method: 'POST', url: '/api/labor-fee-confirmations/batch-update-labor',
    headers: { cookie: actor.cookie }, payload: { recordIds },
  })
  assert.equal((await submit(foreignQuoter)).statusCode, 409)
  assert.equal((await submit(quoter, [legacy.laborId, pending.laborId])).statusCode, 409)
  assert.equal((await list('&category=legacy')).records[0].laborStatus, '审核通过')
  const updated = await submit()
  assert.equal(updated.statusCode, 200, updated.body)
  assert.equal(updated.json().count, 1)
  const [updatedRecord] = (await list('&category=legacy')).records
  assert.equal(updatedRecord.laborStatus, '报价处理')
  assert.equal(updatedRecord.legacyLaborId, legacyId)
  assert.equal(updatedRecord.syncStatus, 'synced')
  assert.equal((await submit()).statusCode, 409)

  const action = (actor: typeof quoter, actionName: string) => app.inject({ method: 'POST',
    url: '/api/labor-fee-confirmations/' + legacy.laborId + '/actions', headers: { cookie: actor.cookie }, payload: { action: actionName },
  })
  const review = await action(quoter, 'submit_review')
  assert.equal(review.statusCode, 200, review.body)
  const approval = await action(boss, 'approve')
  assert.equal(approval.statusCode, 200, approval.body)
  assert.deepEqual((await pool.query('SELECT id, status FROM supplier_contracts WHERE production_quote_id = $1', [legacy.quoteId])).rows,
    [{ id: legacy.contractId, status: '已变更' }])
  assert.equal((await pool.query("SELECT id FROM outbox_messages WHERE topic = 'feishu.new_quote.update' AND aggregate_id = $1", [legacy.laborId])).rowCount, 0)
})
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

  const sessions = await Promise.all(['purchaser', 'quoter', 'boss', 'order_follower'].map(async (role) => {
    const unionId = `closed-update-${role}`
    const session = randomUUID()
    const user = await pool.query<{ id: string }>('INSERT INTO users (name, feishu_union_id) VALUES ($1, $1) RETURNING id', [unionId])
    const userId = user.rows[0]!.id
    await pool.query('INSERT INTO role_assignments (user_id, role_id) SELECT $1, id FROM roles WHERE code = $2', [userId, role])
    await pool.query("INSERT INTO auth_sessions (id, union_id, name, expires_at) VALUES ($1, $2, $2, now() + interval '1 hour')", [session, unionId])
    return { userId, unionId, cookie: `${config.AUTH_SESSION_COOKIE}=${session}` }
  }))
  const [buyer, quoter, boss, follower] = sessions as [typeof sessions[number], typeof sessions[number], typeof sessions[number], typeof sessions[number]]
  const quoteId = randomUUID(), orderId = randomUUID(), sourceId = randomUUID(), laborId = randomUUID(), contractId = randomUUID()
  await pool.query("INSERT INTO quotes (id, owner_id, status, payload) VALUES ($1, $2, 'approved', '{}')", [quoteId, buyer.userId])
  await pool.query(`INSERT INTO production_orders (id, quote_id, quote_version, salesperson_union_id, handler_union_id,
    payload, order_type, workflow_status, close_status, close_reviewed_by_union_id, close_reviewed_at, close_review_note, sample_result, shipped)
    VALUES ($1, $2, 1, 'closed-update-sales', $5, $3, '大货', '已结单', '已通过', $4, now(), '同意结单', '入库发货', '已发货')`,
  [orderId, quoteId, { workflowEntry: 'labor', samplePhotosSubmittedAt: '2026-11-01', sampleImages: [{ file_token: 'rec-original-image' }], fields: { 采购下单完成的时间: 1760000000000 } }, boss.unionId, follower.unionId])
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
  const precheck = (ids: string[]) => request(follower, '/api/batch-preflight', { action: 'production.update_labor', ids })
  const submit = (actor: typeof follower, recordIds: string[]) => app.inject({ method: 'POST', url: '/api/production-orders/update-labor', headers: { cookie: actor.cookie }, payload: { recordIds } })
  assert.equal((await request(buyer, `/api/supplier-contracts/${contractId}`)).canUpdateLabor, false)
  for (const actor of [buyer, quoter]) assert.equal((await submit(actor, [orderId])).statusCode, 403)
  assert.equal((await submit(follower, [contractId])).statusCode, 409)
  const preflight = await precheck([orderId])
  assert.deepEqual(preflight.eligible.map((row: { id: string }) => row.id), [orderId])
  assert.deepEqual(preflight.ineligible, [])
  const updated = await request(follower, '/api/production-orders/update-labor', { recordIds: [orderId] })
  assert.equal(updated.updated[0].recordId, orderId)
  assert.equal(updated.updated[0].contractId, contractId)
  assert.equal(updated.updated[0].laborId, laborId)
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
  const pending = await precheck([orderId])
  assert.equal(pending.eligible.length, 0)
  assert.equal((await request(buyer, `/api/supplier-contracts/${contractId}`)).canUpdateLabor, false)
  const duplicate = await submit(follower, [orderId])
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
    VALUES ($1, $2, 1, 'closed-update-sales', $4, $3, '大货', '待合同下单', '待审核')`,
  [skippedOrderId, quoteId, { workflowEntry: 'labor', skipLaborConfirmation: true, quoterUnionId: quoter.unionId }, follower.unionId])
  await pool.query(`INSERT INTO production_quotes (id, source_base_token, source_table_id, production_order_id, status,
    labor_status, labor_type, contract_status, supplier_name, purchaser_union_id, payload)
    VALUES ($1, 'closed-update', 'closed-update', $2, '审核通过', '审核通过', '原始工费', '未下发', '验收供应商', $3, $4)`,
  [skippedSourceId, skippedOrderId, buyer.unionId, { fields: { SKU: 'SKIPPED-UPDATE-SKU' } }])
  await pool.query("INSERT INTO supplier_contracts (id, production_quote_id, status, supplier_name, final_amount) VALUES ($1, $2, '未下发', '验收供应商', 0)", [skippedContractId, skippedSourceId])
  assert.equal((await request(buyer, `/api/supplier-contracts/${skippedContractId}`)).canUpdateLabor, false)
  const batch = [orderId, skippedOrderId]
  assert.equal((await submit(follower, batch)).statusCode, 409)
  assert.match((await precheck(batch)).ineligible[0].reason, /工费/)
  await pool.query('INSERT INTO labor_fee_confirmations (id, production_quote_id, status, owner_id) VALUES ($1, $2, $3, $4)', [randomUUID(), skippedSourceId, '审核通过', quoter.userId])
  await pool.query("UPDATE production_orders SET payload = payload - 'skipLaborConfirmation' WHERE id = $1", [skippedOrderId])
  assert.match((await precheck(batch)).ineligible[0].reason, /结单申请/)
  assert.equal((await submit(follower, batch)).statusCode, 409)
  await pool.query("UPDATE production_orders SET close_status = NULL, handler_union_id = 'other-follower' WHERE id = $1", [skippedOrderId])
  const foreign = await precheck(batch)
  assert.equal(foreign.ineligible[0].sku, '')
  assert.equal((await submit(follower, batch)).statusCode, 409)
  assert.equal((await pool.query('SELECT status FROM labor_fee_confirmations WHERE id = $1', [laborId])).rows[0].status, '审核通过')
  assert.equal((await pool.query("SELECT id FROM notifications WHERE recipient_union_id = $1 AND notification_type = 'labor.update_labor'", [quoter.unionId])).rowCount, 1)
  await pool.query('UPDATE production_orders SET handler_union_id = $2 WHERE id = $1', [skippedOrderId, follower.unionId])
  assert.equal((await precheck(batch)).eligible.length, 2)
  const blocker = await pool.connect()
  try {
    await blocker.query('BEGIN')
    await blocker.query('UPDATE production_orders SET handler_union_id = $2 WHERE id = $1', [skippedOrderId, 'other-follower'])
    const waiting = submit(follower, batch)
    for (let attempt = 0; attempt < 100; attempt++) {
      const locked = await blocker.query(`SELECT 1 FROM pg_stat_activity WHERE pg_backend_pid() = ANY(pg_blocking_pids(pid))`)
      if (locked.rowCount) break
      assert.ok(attempt < 99, 'expected production update to wait on the reassigned order')
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    await blocker.query('COMMIT')
    assert.equal((await waiting).statusCode, 409)
  } finally {
    await blocker.query('ROLLBACK')
    blocker.release()
  }
  await pool.query('UPDATE production_orders SET handler_union_id = $2 WHERE id = $1', [skippedOrderId, follower.unionId])
  const completed = await submit(follower, [...batch, orderId])
  assert.equal(completed.statusCode, 200, completed.body)
  assert.equal(completed.json().updated.length, 2)
  assert.equal((await snapshotOrder()).workflow_status, '已结单')
  assert.equal((await pool.query('SELECT workflow_status FROM production_orders WHERE id = $1', [skippedOrderId])).rows[0].workflow_status, '工费确认中')

  await t.test('工费管理批量更新整批复核并保留生产结单', async () => {
    const appConfig = { ...config, FEISHU_LABOR_CONTRACT_BASE_TOKEN: 'isolated-source', FEISHU_NEW_QUOTE_TABLE_ID: 'isolated-table' }
    const laborApp = Fastify()
    try {
      await laborApp.register(cookie)
      await registerLaborWorkspaceActionRoutes(laborApp, appConfig, pool)
      const externalLaborId = (await pool.query<{ id: string }>(
        'SELECT id FROM labor_fee_confirmations WHERE production_quote_id = $1', [skippedSourceId],
      )).rows[0]!.id
      await pool.query(`UPDATE production_quotes SET source_base_token = 'local', source_table_id = 'production_orders',
        payload = payload || '{"source":{"origin":"local_production_order"}}'::jsonb WHERE id = $1`, [sourceId])
      await pool.query(`UPDATE production_quotes SET source_base_token = 'isolated-source', source_table_id = 'isolated-table',
        feishu_record_id = 'rec-isolated-update', effective_quoter_union_id = $2 WHERE id = $1`, [skippedSourceId, quoter.unionId])
      const ids = [laborId, externalLaborId]
      await pool.query("UPDATE production_quotes SET labor_status = '审核通过', contract_status = '已下发' WHERE id = ANY($1::uuid[])", [[sourceId, skippedSourceId]])
      await pool.query("UPDATE labor_fee_confirmations SET status = '审核通过' WHERE id = ANY($1::uuid[])", [ids])
      await pool.query("UPDATE supplier_contracts SET status = '已下发' WHERE id = ANY($1::uuid[])", [[contractId, skippedContractId]])
      const batchUpdate = (actor: typeof quoter, recordIds: string[]) => laborApp.inject({
        method: 'POST', url: '/api/labor-fee-confirmations/batch-update-labor',
        headers: { cookie: actor.cookie }, payload: { recordIds },
      })
      const statuses = async () => (await pool.query(
        'SELECT status FROM labor_fee_confirmations WHERE id = ANY($1::uuid[]) ORDER BY id', [ids],
      )).rows.map(({ status }) => status)

      assert.equal((await request(quoter, '/api/labor-fee-confirmations')).canUpdateLabor, true)
      assert.equal((await batchUpdate(follower, ids)).statusCode, 403)
      const rejected = await batchUpdate(quoter, [laborId, randomUUID()])
      assert.equal(rejected.statusCode, 409, rejected.body)
      assert.deepEqual(await statuses(), ['审核通过', '审核通过'])
      const updated = await batchUpdate(quoter, [...ids, laborId])
      assert.equal(updated.statusCode, 200, updated.body)
      assert.equal(updated.json().count, 2)
      assert.deepEqual(await statuses(), ['报价处理', '报价处理'])
      assert.equal((await batchUpdate(quoter, ids)).statusCode, 409)
      assert.equal((await snapshotOrder()).workflow_status, '已结单')
      const review = await request(quoter, `/api/labor-fee-confirmations/${laborId}/actions`, { action: 'submit_review' })
      assert.equal(review.status, '老板审核')
      const approval = await request(boss, `/api/labor-fee-confirmations/${laborId}/actions`, { action: 'approve' })
      assert.equal(approval.contractStatus, '已变更')
    } finally {
      await laborApp.close()
    }
  })
})

test('rejects a batch containing a void contract atomically', async () => {
    const { pool, queries } = fakePool([contractRow(), contractRow({ production_order_id: 'po2', contract_id: 'c2', production_quote_id: 'pq2', labor_id: 'l2', contract_status: '已作废' })])
    await assert.rejects(
      () => initiateContractUpdateLabor(pool, config, {
        recordIds: ['po1', 'po2'],
        ...followerInput,
      }),
      (error: unknown) => error instanceof ContractUpdateLaborError && error.code === 'contract_update_labor_not_allowed',
    )
    assert.equal(queries.some(({ sql }) => sql.startsWith('UPDATE ')), false)
    assert.equal(queries.some(({ sql }) => sql.includes('INSERT INTO notifications')), false)
    assert.equal(queries.at(-1)?.sql, 'ROLLBACK')
})

test('HTTP routes require follower production action and reject old contract and labor routes', async (t) => {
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
  const old = await purchaserApp.inject({
    method: 'POST',
    url: '/api/supplier-contracts/update-labor',
    headers: { cookie: 'test_session=s1' },
    payload: { recordIds: ['c1'], reason: '重新核价' },
  })
  assert.equal(old.statusCode, 403)
  const authorized = await createApp('order_follower', ['workspace.access', 'production.update_labor'])
  const ok = await authorized.inject({ method: 'POST', url: '/api/production-orders/update-labor', headers: { cookie: 'test_session=s1' }, payload: { recordIds: ['po1'] } })
  assert.equal(ok.statusCode, 200, ok.body)
  assert.equal(ok.json().updated[0].recordId, 'po1')

  const followerApp = await createApp('order_follower', ['workspace.access', 'contract.return_modification'])
  const followerDenied = await followerApp.inject({
    method: 'POST',
    url: '/api/production-orders/update-labor',
    headers: { cookie: 'test_session=s2' },
    payload: { recordIds: ['po1'] },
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
