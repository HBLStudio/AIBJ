import assert from 'node:assert/strict'
import test from 'node:test'
import { buildApp } from './app.js'
import { loadConfig } from '../../shared/config.js'

test('production action route preserves batch void mode through validation and rejects it under lock', async () => {
  const calls: string[] = []
  const query = async (sql: string) => {
    calls.push(sql)
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'admin', user_id: 'admin-user', name: '测试管理员', acting_as_role: null }] }
    if (sql.includes('SELECT DISTINCT p.action_key')) return { rows: [{ action_key: 'production.void' }] }
    if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'super_admin' }] }
    if (sql.includes('SELECT po.id, po.feishu_record_id')) return { rows: [{
      id: '22222222-2222-4222-8222-222222222222', feishu_record_id: null, create_method: 'manual', order_type: '样品',
      salesperson_union_id: 'owner', handler_union_id: null, workflow_status: '待指派跟单员',
      payload: { needsCadConfirmation: true }, void_status: null, cad_result: null, sample_result: null, remake_result: null, shipped: null,
    }] }
    return { rows: [] }
  }
  const pool = { query, connect: async () => ({ query, release() {} }) } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  try {
    const response = await app.inject({ method: 'POST', url: '/api/production-workspace/22222222-2222-4222-8222-222222222222/actions', headers: { cookie: 'test_session=session-test' }, payload: { action: 'void', reason: '客户取消', expectedVoidMode: 'request' } })
    assert.equal(response.statusCode, 409, response.body)
    assert.equal(response.json().error, 'production_order_void_mode_changed')
    assert.ok(calls.some(sql => sql.includes('FOR UPDATE OF po')))
    assert.equal(calls.some(sql => /^(UPDATE|DELETE|INSERT)/.test(sql)), false)
    const invalid = await app.inject({ method: 'POST', url: '/api/production-workspace/22222222-2222-4222-8222-222222222222/actions', headers: { cookie: 'test_session=session-test' }, payload: { action: 'void', expectedVoidMode: 'invalid' } })
    assert.equal(invalid.statusCode, 400, invalid.body)
  } finally { await app.close() }
})
