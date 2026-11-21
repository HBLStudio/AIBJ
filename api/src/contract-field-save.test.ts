import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { loadConfig } from '../../shared/config.js'
import { registerContractRoutes } from './contract-routes.js'
import { registerNewQuoteWorkspaceRoutes } from './new-quote-workspaces.js'

async function fixture(role = 'workspace_editor', workspace = 'contract') {
  const calls: Array<{ sql: string; params: unknown[] }> = []
  const state = {
    fields: { 生产要求: '原要求', 工费: '88', SKU: 'TEST' } as Record<string, unknown>,
    finalPrice: '2.345' as string | number | null, finalPlateFee: '3' as string | number | null,
    version: 8, contractStatus: '已下发', revoked: false, failAudit: false, revokeOnContractLock: false,
  }
  let before: typeof state
  const query = async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params })
    if (sql === 'BEGIN') { before = structuredClone(state); return { rows: [] } }
    if (sql === 'ROLLBACK') { Object.assign(state, before); return { rows: [] } }
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'me', user_id: 'user', name: '测试' }] }
    if (sql.includes('FROM personnel_workspace_scopes')) return { rows: state.revoked ? [] : [{ role_code: role, workspace }] }
    if (sql.includes('FROM role_assignments')) {
      const workspaces = params[1] as string[]
      return { rows: !state.revoked && workspaces?.includes(workspace) ? [{ code: role, workspace }] : [] }
    }
    const row = {
      id: 'contract', labor_id: 'labor', production_quote_id: 'quote', fields: state.fields,
      payload: { fields: state.fields }, labor_status: '审核通过', contract_status: state.contractStatus,
      quoter_union_id: 'other', purchaser_union_id: 'other', final_price: state.finalPrice,
      final_plate_fee: state.finalPlateFee, version: state.version, labor_version: state.version,
      feishu_record_id: null, created_at: '2026-11-13', updated_at: '2026-11-13',
    }
    if (sql.includes('FOR UPDATE OF c') && state.revokeOnContractLock) state.revoked = true
    if (sql.includes('FROM supplier_contracts c') && sql.includes('SELECT')) return { rows: [row] }
    if (sql.startsWith('SELECT l.id')) return { rows: [{ ...row, id: 'labor' }] }
    if (sql.includes('FOR UPDATE OF pq, l')) return { rows: [row] }
    if (sql.startsWith('UPDATE labor_fee_confirmations SET final_price')) state.finalPrice = params[1] as number | null
    if (sql.startsWith('UPDATE labor_fee_confirmations SET final_plate_fee')) state.finalPlateFee = params[1] as number | null
    if (sql.startsWith('UPDATE labor_fee_confirmations SET version')) state.version++
    if (sql.startsWith('UPDATE production_quotes SET payload')) state.fields = (params[1] as { fields: Record<string, unknown> }).fields
    if (sql.startsWith('UPDATE supplier_contracts SET status')) state.contractStatus = '已变更'
    if (state.failAudit && sql.includes('INSERT INTO labor_save_records')) throw new Error('audit failed')
    if (sql.includes('MAX(version)')) return { rows: [{ version: 1 }] }
    return { rows: [] }
  }
  const pool = { query, connect: async () => ({ query, release() {} }) } as never
  const app = Fastify()
  await app.register(cookie)
  const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' })
  await registerContractRoutes(app, config, pool)
  await registerNewQuoteWorkspaceRoutes(app, config, pool)
  const request = (method: 'GET' | 'PUT' | 'POST', url: string, payload?: Record<string, unknown>) =>
    app.inject({ method, url, payload, headers: { cookie: 'test_session=test' } })
  const read = () => request('GET', '/api/supplier-contracts/contract')
  const save = (fields: Record<string, unknown>, fieldSaveToken: unknown) =>
    request('PUT', '/api/supplier-contracts/contract', { fields, fieldSaveToken })
  return { app, calls, state, read, save, request }
}

test('contract save rechecks editor after the contract lock has been acquired', async t => {
  const f = await fixture()
  t.after(() => f.app.close())
  const token = (await f.read()).json().fieldSaveToken
  f.state.revokeOnContractLock = true
  const response = await f.save({ 最终价格: '99' }, token)
  assert.equal(response.statusCode, 403, response.body)
  assert.equal(f.state.finalPrice, '2.345')
  assert.equal(f.calls.some(c => c.sql === 'COMMIT' || c.sql.startsWith('UPDATE ')), false)
})

test('contract editor without labor scope saves authoritative values and marks an issued contract changed', async t => {
  const f = await fixture()
  t.after(() => f.app.close())
  const detail = await f.read()
  const response = await f.save({ 最终价格: '0', 最终版费: '', 生产要求: '' }, detail.json().fieldSaveToken)
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(f.state.finalPrice, 0)
  assert.equal(f.state.finalPlateFee, null)
  assert.equal(f.state.fields.生产要求, '')
  assert.equal(f.state.contractStatus, '已变更')
  assert.ok(f.calls.some(c => c.sql.includes('INSERT INTO labor_save_records')))
  assert.ok(f.calls.some(c => c.sql.includes('INSERT INTO contract_save_records')))
  assert.equal(f.calls.some(c => /(?:UPDATE|INSERT INTO|DELETE FROM) (?:file_assets|contract_export_records|contract_export_items)/.test(c.sql)), false)
  assert.equal((await f.request('GET', '/api/labor-fee-confirmations/labor')).statusCode, 403)
})

test('contract save rejects reader, stale snapshot, invalid money, source fields and revoked scope', async t => {
  const reader = await fixture('workspace_reader')
  const editor = await fixture()
  t.after(async () => { await reader.app.close(); await editor.app.close() })
  assert.equal((await reader.save({ 最终价格: '1' }, (await reader.read()).json().fieldSaveToken)).statusCode, 403)
  const token = (await editor.read()).json().fieldSaveToken
  for (const fields of [{ SKU: 'forged' }, { 合同状态: '已下发' }, { 半成品重量: 9 }, { 数量: 9 }, { 最终价格: '-1' }]) {
    assert.equal((await editor.save(fields, token)).statusCode, 400)
  }
  editor.state.fields.生产要求 = '并发修改'
  assert.equal((await editor.save({ 最终价格: '1' }, token)).statusCode, 409)
  assert.equal(editor.state.finalPrice, '2.345')
  editor.state.revoked = true
  assert.equal((await editor.save({ 最终价格: '1' }, token)).statusCode, 403)
})

test('contract save rolls back source values and status when audit persistence fails', async t => {
  const f = await fixture()
  t.after(() => f.app.close())
  const token = (await f.read()).json().fieldSaveToken
  f.state.failAudit = true
  const result = await f.save({ 最终价格: '4' }, token)
  assert.equal(result.statusCode, 500)
  assert.equal(f.state.finalPrice, '2.345')
  assert.equal(f.state.contractStatus, '已下发')
})

test('explicitly cleared confirmation prices stay empty in detail instead of resurfacing ordinary labor fees', async t => {
  const f = await fixture()
  t.after(() => f.app.close())
  f.state.fields.给供应商的版费 = '99'
  const response = await f.save({ 最终价格: '', 最终版费: '' }, (await f.read()).json().fieldSaveToken)
  assert.equal(response.statusCode, 200, response.body)
  const current = (await f.read()).json()
  assert.equal(current.finalPrice, null)
  assert.equal(current.finalPlateFee, null)
  assert.equal(f.state.fields.工费, '88')
  assert.equal(f.state.fields.给供应商的版费, '99')
})

test('labor editor saves final confirmation after approval but cannot forge calculated or system fields', async t => {
  const f = await fixture('workspace_editor', 'labor')
  t.after(() => f.app.close())
  assert.equal((await f.request('PUT', '/api/labor-fee-confirmations/labor', { fields: { 最终价格: '0.12345' } })).statusCode, 200)
  assert.equal(f.state.finalPrice, 0.123)
  assert.equal((await f.request('PUT', '/api/labor-fee-confirmations/labor', { fields: { 生产要求: '范围编辑维护' } })).statusCode, 200)
  assert.equal(f.state.fields.生产要求, '范围编辑维护')
  for (const fields of [{ 半成品重量: '100' }, { 合同状态: '已下发' }, { 确认工费状态: '审核通过' }]) {
    const result = await f.request('PUT', '/api/labor-fee-confirmations/labor', { fields })
    assert.equal(result.statusCode, 400, result.body)
  }
})
