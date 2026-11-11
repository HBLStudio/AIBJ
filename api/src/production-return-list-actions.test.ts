import assert from 'node:assert/strict'
import test from 'node:test'
import { buildApp } from './app.js'
import { loadConfig } from '../../shared/config.js'

const policies = ['confirm_cad', 'return_to_step', 'submit_sample_photos', 'void', 'confirm_void']

for (const scenario of [
  { role: 'order_follower', status: '待提交CAD', actions: ['return_to_step'] },
  { role: 'sales', status: '待提交CAD', actions: ['return_to_step', 'void'] },
  { role: 'order_follower', status: '待提交CAD', denied: true, actions: [] },
  { role: 'sales', status: '待确认CAD', actions: ['confirm_cad', 'void'] },
  { role: 'order_follower', status: '工费确认中', actions: [] },
  { role: 'order_follower', status: '待合同下单', contractStatus: '已下发', actions: [] },
  { role: 'super_admin', status: '待确认CAD', actions: ['confirm_cad', 'void'] },
  { role: 'sales', status: '待确认CAD', owner: 'someone-else', actions: [] },
  { role: 'production_reader', status: '待确认CAD', actions: [] },
  { role: 'sales', status: '待确认作废', actions: [] },
  { role: 'super_admin', status: '已完成', actions: [] },
  { role: 'sales', status: '待确认CAD', denied: true, actions: ['confirm_cad', 'void'] },
]) {
  test('return row action obeys ownership and policy: ' + JSON.stringify(scenario), async () => {
    const allowed = policies.filter((action) => !scenario.denied || action !== 'return_to_step')
    const pool = { query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'current-user', name: '测试用户', user_id: 'user-1', acting_as_role: null }] }
      if (sql.includes('FROM role_assignments') && !sql.includes('SELECT DISTINCT p.action_key')) return { rows: [{ code: scenario.role }] }
      if (sql.includes('SELECT DISTINCT p.action_key')) return { rows: allowed.map((action) => ({ action_key: 'production.' + action })) }
      if (sql.startsWith('SELECT COUNT(*)')) return { rows: [{ count: '1' }] }
      if (sql.includes('SELECT po.id, po.feishu_record_id')) return { rows: [{
        id: 'production-1', feishu_record_id: null, create_method: 'manual', order_type: '大货', workflow_status: scenario.status,
        salesperson_union_id: scenario.owner ?? (scenario.role === 'order_follower' ? 'other-sales' : 'current-user'), handler_union_id: scenario.role === 'order_follower' ? 'current-user' : 'other-follower',
        payload_needs_cad_confirmation: 'true', cad_result: '可生产', sample_result: null, remake_result: null, shipped: null, void_status: null,
        contract_status: scenario.contractStatus ?? null, contract_previously_issued: scenario.contractStatus === '已下发',
        list_payload: {}, product_images: [], created_at: '2026-10-28T01:00:00Z',
      }] }
      return { rows: [] }
    } } as never
    const app = await buildApp(loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), pool)
    try {
      const response = await app.inject({ method: 'GET', url: '/api/production-workspace', headers: { cookie: 'test_session=session-test' } })
      assert.equal(response.statusCode, 200, response.body)
      assert.deepEqual(response.json().permissions.actions, allowed)
      assert.deepEqual(response.json().records[0].actions, scenario.actions)
    } finally { await app.close() }
  })
}
