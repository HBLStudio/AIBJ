import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { buildApp } from './app.js'
import {
  laborWorkflowNextStatuses,
  parseWorkflowNextQuery,
  quoteWorkflowNextStatuses,
} from './workflow-next.js'

test('parseWorkflowNextQuery accepts quote and laborFee advance actions', () => {
  assert.deepEqual(parseWorkflowNextQuery({ recordType: 'quote', currentRecordId: 'rec-1', afterAction: 'submit_review' }), {
    recordType: 'quote',
    currentRecordId: 'rec-1',
    afterAction: 'submit_review',
  })
  assert.deepEqual(parseWorkflowNextQuery({ recordType: 'laborFee', currentRecordId: 'rec-2', afterAction: 'approve' }), {
    recordType: 'laborFee',
    currentRecordId: 'rec-2',
    afterAction: 'approve',
  })
})

test('parseWorkflowNextQuery rejects missing or invalid fields', () => {
  assert.deepEqual(parseWorkflowNextQuery({}), { error: 'invalid_workflow_record_type' })
  assert.deepEqual(parseWorkflowNextQuery({ recordType: 'contract', currentRecordId: 'rec-1', afterAction: 'submit_review' }), { error: 'invalid_workflow_record_type' })
  assert.deepEqual(parseWorkflowNextQuery({ recordType: 'quote', currentRecordId: 'rec-1', afterAction: 'return' }), { error: 'invalid_workflow_action' })
  assert.deepEqual(parseWorkflowNextQuery({ recordType: 'quote', afterAction: 'approve' }), { error: 'invalid_workflow_current_record' })
  assert.deepEqual(parseWorkflowNextQuery({ recordType: 'quote', currentRecordId: 'x'.repeat(201), afterAction: 'approve' }), { error: 'invalid_workflow_current_record' })
})

test('workflow next statuses match salesperson, quoter and boss queues', () => {
  assert.deepEqual(quoteWorkflowNextStatuses('submit_review'), ['business_confirmation', 'returned'])
  assert.deepEqual(quoteWorkflowNextStatuses('approve'), ['quote_review'])
  assert.deepEqual(laborWorkflowNextStatuses('submit_review'), ['报价处理', '退回报价'])
  assert.deepEqual(laborWorkflowNextStatuses('approve'), ['老板审核'])
})

function sessionPool(unionId: string, userId: string, roles: string[], extra?: (sql: string, values?: unknown[]) => { rows: unknown[] } | null) {
  return {
    query: async (sql: string, values?: unknown[]) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: unionId, name: '测试用户', avatar_url: null, acting_as_role: null, user_id: userId }] }
      if (sql.includes('FROM role_assignments')) return { rows: roles.map((code) => ({ code })) }
      const extraResult = extra?.(sql, values)
      if (extraResult) return extraResult
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
}

test('workflow next requires login', async () => {
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791' }), null)
  const response = await app.inject({ method: 'GET', url: '/api/workflow/next?recordType=quote&currentRecordId=rec-1&afterAction=submit_review' })
  assert.equal(response.statusCode, 401)
  await app.close()
})

test('workflow next rejects invalid query with stable error codes', async () => {
  const pool = sessionPool('on_sales', 'sales-id', ['sales'])
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({
    method: 'GET',
    url: '/api/workflow/next?recordType=quote&currentRecordId=rec-1&afterAction=return',
    headers: { cookie: 'test_session=session-test' },
  })
  assert.equal(response.statusCode, 400)
  assert.deepEqual(response.json(), { error: 'invalid_workflow_action' })
  await app.close()
})

for (const recordType of ['quote', 'laborFee']) {
  test(`${recordType} next rejects test scope for another administrator before selecting records`, async () => {
    const pool = sessionPool('on_other', 'admin-id', ['super_admin'], sql =>
      sql.includes('FROM quotes q') || sql.includes('FROM labor_fee_confirmations l') ? { rows: [] } : null)
    const app = await buildApp(loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), pool)
    try {
      const response = await app.inject({
        url: `/api/workflow/next?recordType=${recordType}&currentRecordId=rec-current&afterAction=approve&scope=test`,
        headers: { cookie: 'test_session=s' },
      })
      assert.equal(response.statusCode, 403)
      assert.deepEqual(response.json(), { error: 'test_record_scope_forbidden' })
      const invalid = await app.inject({
        url: `/api/workflow/next?recordType=${recordType}&currentRecordId=rec-current&afterAction=approve&scope=all`,
        headers: { cookie: 'test_session=s' },
      })
      assert.equal(invalid.statusCode, 400)
      assert.deepEqual(invalid.json(), { error: 'invalid_test_record_scope' })
    } finally { await app.close() }
  })
}

test('salesperson workflow next returns a previous pending quote they can submit', async () => {
  const seen: Array<{ sql: string; values?: unknown[] }> = []
  const pool = sessionPool('on_sales', 'sales-id', ['sales'], (sql, values) => {
    seen.push({ sql, values })
    if (sql.includes('FROM quotes q') && sql.includes('LIMIT 1')) {
      assert.equal(sql.includes("q.status = ANY("), true)
      assert.equal(sql.includes("识别状态"), true)
      assert.equal(sql.includes('quote_position.position > current_quote.position'), true)
      assert.equal((values ?? []).includes('rec-current'), true)
      assert.deepEqual((values ?? []).find((value) => Array.isArray(value)), ['business_confirmation', 'returned'])
      return { rows: [{ record_id: 'rec-next' }] }
    }
    return null
  })
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({
    method: 'GET',
    url: '/api/workflow/next?recordType=quote&currentRecordId=rec-current&afterAction=submit_review',
    headers: { cookie: 'test_session=session-test' },
  })
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), { recordId: 'rec-next' })
  assert.equal(seen.some((item) => item.sql.includes('FROM quotes q')), true)
  await app.close()
})

test('quoter workflow next only looks at assigned quotes under review', async () => {
  const pool = sessionPool('on_quoter', 'quoter-id', ['quoter'], (sql, values) => {
    if (sql.includes('FROM quotes q') && sql.includes('LIMIT 1')) {
      assert.deepEqual((values ?? []).find((value) => Array.isArray(value)), ['quote_review'])
      assert.equal((values ?? []).includes('on_quoter'), true)
      assert.equal(sql.includes("识别状态"), true)
      assert.equal(sql.includes('quote_position.position > current_quote.position'), true)
      assert.equal(sql.includes('< current_quote.ordinary_group'), true)
      return { rows: [] }
    }
    return null
  })
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({
    method: 'GET',
    url: '/api/workflow/next?recordType=quote&currentRecordId=rec-current&afterAction=approve',
    headers: { cookie: 'test_session=session-test' },
  })
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), { recordId: null })
  await app.close()
})

test('salesperson cannot query the quoter quote queue', async () => {
  const pool = sessionPool('on_sales', 'sales-id', ['sales'])
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({
    method: 'GET',
    url: '/api/workflow/next?recordType=quote&currentRecordId=rec-current&afterAction=approve',
    headers: { cookie: 'test_session=session-test' },
  })
  assert.equal(response.statusCode, 403)
  assert.deepEqual(response.json(), { error: 'workflow_next_forbidden' })
  await app.close()
})

test('labor quoter workflow next returns assigned pending labor records', async () => {
  const pool = sessionPool('on_quoter', 'quoter-id', ['quoter'], (sql, values) => {
    if (sql.includes('FROM labor_fee_confirmations l') && sql.includes('LIMIT 1')) {
      assert.deepEqual((values ?? []).find((value) => Array.isArray(value)), ['报价处理', '退回报价'])
      assert.equal((values ?? []).includes('on_quoter'), true)
      assert.equal(sql.includes('effective_quoter_union_id'), true)
      assert.equal(sql.includes('ORDER BY l.updated_at DESC'), true)
      return { rows: [{ record_id: 'rec-labor-next' }] }
    }
    return null
  })
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({
    method: 'GET',
    url: '/api/workflow/next?recordType=laborFee&currentRecordId=rec-labor-current&afterAction=submit_review',
    headers: { cookie: 'test_session=session-test' },
  })
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), { recordId: 'rec-labor-next' })
  await app.close()
})

test('boss workflow next returns pending labor reviews', async () => {
  const pool = sessionPool('on_boss', 'boss-id', ['boss'], (sql, values) => {
    if (sql.includes('FROM labor_fee_confirmations l') && sql.includes('LIMIT 1')) {
      assert.deepEqual((values ?? []).find((value) => Array.isArray(value)), ['老板审核'])
      assert.equal(sql.includes("pq.labor_status <> '报价处理'"), true)
      assert.equal(sql.includes('effective_quoter_union_id'), false)
      return { rows: [{ record_id: 'rec-boss-next' }] }
    }
    return null
  })
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({
    method: 'GET',
    url: '/api/workflow/next?recordType=laborFee&currentRecordId=rec-labor-current&afterAction=approve',
    headers: { cookie: 'test_session=session-test' },
  })
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), { recordId: 'rec-boss-next' })
  await app.close()
})

test('quoter cannot query the boss labor queue', async () => {
  const pool = sessionPool('on_quoter', 'quoter-id', ['quoter'])
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({
    method: 'GET',
    url: '/api/workflow/next?recordType=laborFee&currentRecordId=rec-labor-current&afterAction=approve',
    headers: { cookie: 'test_session=session-test' },
  })
  assert.equal(response.statusCode, 403)
  assert.deepEqual(response.json(), { error: 'workflow_next_forbidden' })
  await app.close()
})

test('workflow next returns 503 when lookup fails', async () => {
  const pool = sessionPool('on_sales', 'sales-id', ['sales'], (sql) => {
    if (sql.includes('FROM quotes q') && sql.includes('LIMIT 1')) throw new Error('db down')
    return null
  })
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({
    method: 'GET',
    url: '/api/workflow/next?recordType=quote&currentRecordId=rec-current&afterAction=submit_review',
    headers: { cookie: 'test_session=session-test' },
  })
  assert.equal(response.statusCode, 503)
  assert.equal(response.json().error, 'workflow_next_unavailable')
  assert.match(String(response.json().requestId ?? ''), /.+/)
  await app.close()
})
