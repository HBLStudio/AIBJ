import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { buildApp } from './app.js'
import { mapContractList, mapLaborDetail } from './labor-workspace-map.js'
import type { LaborQueryRow } from './labor-workspace-access.js'

async function save(options: { role?: string; status?: string; lockedStatus?: string; contractStatus?: string; legacy?: boolean; fields: Record<string, string>; failWrite?: boolean; local?: boolean; initialFields?: Record<string, string> }) {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const row = {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', production_quote_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    feishu_record_id: options.local ? null : 'recLabor', labor_status: options.status ?? '审核通过', contract_status: options.contractStatus ?? '已下发',
    legacy_labor_id: options.legacy ? 'old-labor' : null,
    quoter_union_id: 'on_test', labor_type: '原始工费', fields: { 生产要求: '原要求', 工费: '10', ...options.initialFields },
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
    const response = await app.inject({ method: 'PUT', url: `/api/labor-fee-confirmations/${row.feishu_record_id || row.id}`, headers: { cookie: 'test_session=test' }, payload: { fields: options.fields } })
    return { response, queries, row }
  } finally { await app.close() }
}

test('quoter saves requirements before approval with before/after audit and no Feishu formula write', async () => {
  const { response, queries } = await save({ status: '报价处理', fields: { 生产要求: '新要求' } })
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

test('approved requirements-only writes are denied for ordinary jobs on new and legacy labor in every contract state', async t => {
  for (const role of ['quoter', 'design_dev', 'super_admin']) {
    for (const legacy of [false, true]) {
      for (const [contractStatus, requirements] of [['未下发', '新要求'], ['已下发', ''], ['已变更', '0']]) {
        await t.test(`${role}/${legacy ? 'legacy' : 'new'}/${contractStatus}`, async () => {
          const { response, queries } = await save({ role, legacy, contractStatus, fields: { 生产要求: requirements } })
          assert.equal(response.statusCode, 403, response.body)
          assert.equal(queries.some(({ sql }) => /^(?:UPDATE|INSERT INTO|DELETE FROM) (?:production_quotes|labor_fee_confirmations|supplier_contracts|audit_logs|labor_save_records|outbox_messages)\b/.test(sql)), false)
          assert.equal(queries.some(({ sql }) => sql === 'COMMIT'), false)
        })
      }
    }
  }
})

test('approved legacy mixed saves reject the whole request while separate legacy amount editing remains available', async () => {
  const denied = await save({ legacy: true, fields: { 生产要求: '新要求', 最终价格: '20' } })
  assert.equal(denied.response.statusCode, 403, denied.response.body)
  assert.equal(denied.queries.some(({ sql }) => sql.startsWith('UPDATE') || sql.includes('INSERT INTO labor_save_records') || sql === 'COMMIT'), false)
  const allowed = await save({ legacy: true, fields: { 最终价格: '20' } })
  assert.equal(allowed.response.statusCode, 200, allowed.response.body)
  assert.ok(allowed.queries.some(({ sql }) => sql.includes('SET final_price = $2')))
})

test('requirements still accept explicit clearing and text zero before approval', async () => {
  for (const requirements of ['', '0']) {
    const { response, queries } = await save({ status: '退回报价', fields: { 生产要求: requirements } })
    assert.equal(response.statusCode, 200, response.body)
    const payload = queries.find(({ sql }) => sql.includes('UPDATE production_quotes'))?.params?.[1] as { fields: Record<string, string> }
    assert.equal(payload.fields.生产要求, requirements)
  }
})

test('final price save passes the third decimal, zero and clear to storage and audit', async () => {
  for (const [text, expected] of [['3.547', 3.547], ['0', 0], ['', null]] as const) {
    const { response, queries } = await save({ status: '报价处理', fields: { 最终价格: text } })
    assert.equal(response.statusCode, 200, response.body)
    const update = queries.find(({ sql }) => sql.includes('SET final_price = $2'))
    assert.equal(update?.params?.[1], expected)
    const audit = queries.find(({ sql }) => sql.includes('INSERT INTO audit_logs'))
    assert.equal((audit?.params?.[4] as { confirmation: { 最终价格: string | null } }).confirmation.最终价格, expected === null ? null : String(expected))
    assert.ok(queries.some(({ sql }) => sql === 'COMMIT'))
  }
})

test('three decimal price retains save failure rollback and role restrictions', async () => {
  const failed = await save({ status: '报价处理', fields: { 最终价格: '3.547' }, failWrite: true })
  assert.equal(failed.response.statusCode, 500)
  assert.ok(failed.queries.some(({ sql }) => sql === 'ROLLBACK'))
  assert.equal(failed.queries.some(({ sql }) => sql === 'COMMIT'), false)
  for (const role of ['labor_fee_reader', 'purchaser']) {
    const denied = await save({ role, status: '报价处理', fields: { 最终价格: '3.547' } })
    assert.equal(denied.response.statusCode, 403)
    assert.equal(denied.queries.some(({ sql }) => sql.includes('SET final_price = $2')), false)
  }
  const retry = await save({ status: '报价处理', fields: { 最终价格: '3.547' } })
  assert.equal(retry.response.statusCode, 200, retry.response.body)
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

test('local labor material and style edits become the contract values after review', async () => {
  const { response, queries, row } = await save({
    local: true, status: '报价处理', initialFields: { 材质: 'S925', 款式: '戒指' },
    fields: { 材质: '18K', 款式: '吊坠' },
  })
  assert.equal(response.statusCode, 200, response.body)
  const update = queries.find(({ sql }) => sql.includes('UPDATE production_quotes'))
  const payload = update?.params?.[1] as { fields: Record<string, string> }
  assert.equal(payload.fields.材质, '18K')
  assert.equal(payload.fields.款式, '吊坠')
  const snapshot = queries.find(({ sql }) => sql.includes('UPDATE labor_fee_confirmations SET snapshot'))
  assert.deepEqual(JSON.parse(String(snapshot?.params?.[1])).fields, payload.fields)
  const reviewedRow = { ...row, labor_status: '审核通过', fields: payload.fields } as LaborQueryRow
  const detail = mapLaborDetail(reviewedRow)
  const contract = mapContractList(reviewedRow)
  assert.equal(detail.material, '18K')
  assert.equal(detail.style, '吊坠')
  assert.equal(contract.material, '18K')
  assert.equal(contract.style, '吊坠')
  assert.equal(queries.some(({ sql }) => sql.includes('INSERT INTO outbox_messages')), false)
})

test('rechecks approval status under row lock for concurrent saves', async () => {
  for (const legacy of [false, true]) {
    const { response, queries } = await save({ legacy, status: '报价处理', lockedStatus: '审核通过', fields: { 生产要求: '新要求' } })
    assert.equal(response.statusCode, 409, response.body)
    assert.equal(queries.some(({ sql }) => sql.startsWith('UPDATE') || sql.includes('INSERT INTO labor_save_records') || sql === 'COMMIT'), false)
    assert.ok(queries.some(({ sql }) => sql === 'ROLLBACK'))
  }
})

test('labor weight saves retain independent values and clearing when a linked quote has an older weight', async () => {
  const related = { payload: { fields: { 倒模重量: '3', 识别结果: '{"倒模重量":"2"}' } }, final_amount: null }
  for (const weight of ['5', '0', '']) {
    const { response, queries, row } = await save({ local: true, status: '报价处理', initialFields: { 倒模重量: '1.5' }, fields: { 倒模重量: weight } })
    assert.equal(response.statusCode, 200, response.body)
    const payload = queries.find(({ sql }) => sql.includes('UPDATE production_quotes'))?.params?.[1] as { fields: Record<string, string> }
    assert.equal(payload.fields.倒模重量, weight)
    const snapshot = queries.find(({ sql }) => sql.includes('UPDATE labor_fee_confirmations SET snapshot'))
    assert.equal(JSON.parse(String(snapshot?.params?.[1])).fields.倒模重量, weight)
    assert.equal(mapLaborDetail({ ...row, fields: payload.fields } as LaborQueryRow, related).castingWeight, weight)
    assert.equal(queries.some(({ sql }) => sql.startsWith('UPDATE quotes ')), false)
    assert.ok(queries.some(({ sql }) => sql === 'COMMIT'))
  }
  assert.equal(related.payload.fields.倒模重量, '3')
})

test('database errors roll back requirements edits without claiming success', async () => {
  const { response, queries } = await save({ status: '报价处理', fields: { 生产要求: '新要求' }, failWrite: true })
  assert.equal(response.statusCode, 500)
  assert.equal(response.json().error, 'labor_save_failed')
  assert.ok(queries.some(({ sql }) => sql === 'ROLLBACK'))
  assert.equal(queries.some(({ sql }) => sql === 'COMMIT'), false)
})
