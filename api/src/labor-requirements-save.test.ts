import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { buildApp } from './app.js'

async function save(options: { role?: string; status?: string; lockedStatus?: string; fields: Record<string, string>; failWrite?: boolean }) {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const row = {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', production_quote_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    feishu_record_id: 'recLabor', labor_status: options.status ?? '审核通过', contract_status: '已下发',
    quoter_union_id: 'on_test', labor_type: '原始工费', fields: { 生产要求: '原要求', 工费: '10' },
  }
  const query = async (sql: string, params?: unknown[]) => {
    queries.push({ sql, params })
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_test', name: '测试', user_id: 'user-1', acting_as_role: null }] }
    if (sql.includes('FROM role_assignments')) return { rows: [{ code: options.role ?? 'quoter' }] }
    if (sql.includes('FOR UPDATE OF pq, l')) return { rows: [{ ...row, labor_status: options.lockedStatus ?? row.labor_status, payload: { fields: row.fields }, version: 3 }] }
    if (sql.includes('FROM labor_fee_confirmations')) return { rows: [row] }
    if (sql.includes('COALESCE(MAX(version)')) return { rows: [{ version: 1 }] }
    if (sql.includes('UPDATE production_quotes') && options.failWrite) throw new Error('test database unavailable')
    return { rows: [], rowCount: 1 }
  }
  const pool = { query, connect: async () => ({ query, release() {} }) } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  try {
    const response = await app.inject({ method: 'PUT', url: '/api/labor-fee-confirmations/recLabor', headers: { cookie: 'test_session=test' }, payload: { fields: options.fields } })
    return { response, queries }
  } finally { await app.close() }
}

test('quoter explicitly saves approved requirements locally with before/after audit and no Feishu formula write', async () => {
  const { response, queries } = await save({ fields: { 生产要求: '新要求' } })
  assert.equal(response.statusCode, 200, response.body)
  const update = queries.find(({ sql }) => sql.includes('UPDATE production_quotes'))
  assert.deepEqual(update?.params?.[1], { fields: { 生产要求: '新要求', 工费: '10' } })
  assert.equal(queries.some(({ sql }) => sql.includes('INSERT INTO outbox_messages')), false)
  const audit = queries.find(({ sql }) => sql.includes('INSERT INTO audit_logs'))
  assert.equal((audit?.params?.[3] as { fields: Record<string, string> }).fields.生产要求, '原要求')
  assert.equal((audit?.params?.[4] as { fields: Record<string, string> }).fields.生产要求, '新要求')
  assert.ok(queries.some(({ sql }) => sql.includes('INSERT INTO labor_save_records')))
  assert.ok(queries.some(({ sql }) => sql === 'COMMIT'))
})

test('approved field save denies non-quoter and mixed edits without writing data', async () => {
  for (const options of [
    { role: 'boss', fields: { 生产要求: '新要求' } },
    { role: 'quoter', fields: { 生产要求: '新要求', 工费: '20' } },
    { role: 'quoter', fields: { 金价: '600' } },
  ]) {
    const { response, queries } = await save(options)
    assert.equal(response.statusCode, 403, response.body)
    assert.equal(queries.some(({ sql }) => sql.startsWith('UPDATE')), false)
  }
})

test('rechecks approval status under row lock for concurrent saves', async () => {
  const { response, queries } = await save({ status: '报价处理', lockedStatus: '审核通过', fields: { 生产要求: '新要求', 工费: '20' } })
  assert.equal(response.statusCode, 409, response.body)
  assert.equal(queries.some(({ sql }) => sql.startsWith('UPDATE')), false)
  assert.ok(queries.some(({ sql }) => sql === 'ROLLBACK'))
})

test('database errors roll back requirements edits without claiming success', async () => {
  const { response, queries } = await save({ fields: { 生产要求: '新要求' }, failWrite: true })
  assert.equal(response.statusCode, 500)
  assert.equal(response.json().error, 'labor_save_failed')
  assert.ok(queries.some(({ sql }) => sql === 'ROLLBACK'))
  assert.equal(queries.some(({ sql }) => sql === 'COMMIT'), false)
})
