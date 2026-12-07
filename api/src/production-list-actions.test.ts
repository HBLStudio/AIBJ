import assert from 'node:assert/strict'
import test from 'node:test'
import { buildApp } from './app.js'
import { loadConfig } from '../../shared/config.js'

const policies = ['confirm_order', 'submit_cad', 'confirm_cad', 'confirm_supplier', 'withdraw_submission', 'confirm_sample', 'submit_sample_photos', 'submit_mold_photos', 'confirm_remake', 'void', 'confirm_void']

for (const scenario of [
  { role: 'design_dev', status: '待提交CAD', owner: 'someone-else', actions: ['submit_cad'] },
  { role: 'design_dev', status: '待提交CAD', follower: 'someone-else', actions: ['void'] },
  { role: 'design_dev', status: '待确认供应商', needsCad: false, actions: ['confirm_supplier', 'void'] },
  { role: 'design_dev', status: '待指派跟单员', actions: ['confirm_supplier', 'void'] },
  { role: 'sales', status: '待指派跟单员', actions: ['void'] },
  { role: 'sales', status: '待确认CAD', actions: ['void'] },
  { role: 'sales', status: '待指派跟单员', follower: 'other-follower', actions: ['confirm_order', 'void'] },
  { role: 'sales', status: '待提交CAD', actions: ['void'] },
  { role: 'sales', status: '待确认CAD', owner: 'someone-else', actions: [] },
  { role: 'order_follower', status: '待提交CAD', actions: ['confirm_supplier'] },
  { role: 'order_follower', status: '待指派跟单员', actions: ['confirm_supplier'] },
  { role: 'order_follower', status: '待提交CAD', owner: 'other-owner', actions: ['submit_cad'] },
  { role: 'order_follower', status: '待确认供应商', needsCad: false, actions: ['confirm_supplier'] },
  { role: 'order_follower', status: '工费确认中', laborStatus: '报价处理', actions: ['withdraw_submission'] },
  { role: 'order_follower', status: '工费确认中', laborStatus: '老板审核', actions: [] },
  { role: 'order_follower', status: '工费确认中', laborStatus: '退回报价', actions: [] },
  { role: 'order_follower', status: '工费确认中', laborStatus: '报价处理', reviewSubmitted: true, actions: ['withdraw_submission'] },
  { role: 'order_follower', status: '工费确认中', laborStatus: '报价处理', ambiguous: true, actions: [] },
  { role: 'order_follower', status: '待合同下单', contract_status: '未下发', actions: [] },
  { role: 'order_follower', status: '待合同下单', contract_status: '已撤回', previouslyIssued: true, actions: [] },
  { role: 'order_follower', status: '工费确认中', feishuRecordId: 'rec-legacy', actions: [] },
  { role: 'sales', status: '工费确认中', actions: ['void'] },
  { role: 'order_follower', status: '待确认供应商', actions: ['confirm_supplier'] },
  { role: 'order_follower', status: '待提交CAD', follower: 'someone-else', actions: [] },
  { role: 'order_follower', status: '待确认作废', actions: ['confirm_void'] },
  { role: 'production_reader', status: '待确认CAD', actions: [] },
  { role: 'super_admin', status: '待确认CAD', actions: ['confirm_supplier', 'void'] },
  { role: 'super_admin', status: '已完成', actions: [] },
  { role: 'super_admin', status: '已作废', actions: [] },
  { role: 'sales', status: '待确认CAD', denied: 'confirm_cad', actions: ['void'] },
  { role: 'order_follower', status: '工费确认中', extraPolicies: ['request_close'], actions: ['request_close'] },
  { role: 'order_follower', status: '已完成', extraPolicies: ['request_close'], actions: ['request_close'] },
  { role: 'order_follower', status: '工费确认中', follower: 'other-follower', extraPolicies: ['request_close'], actions: [] },
  { role: 'order_follower', status: '已作废', extraPolicies: ['request_close'], actions: [] },
  { role: 'order_follower', status: '待确认作废', extraPolicies: ['request_close'], actions: ['confirm_void'] },
  { role: 'order_follower', status: '结单待审核', closeStatus: '待审核', extraPolicies: ['request_close'], actions: [] },
  { role: 'production_closer', status: '结单待审核', closeStatus: '待审核', extraPolicies: ['approve_close', 'reject_close'], actions: ['approve_close', 'reject_close'] },
  { role: 'production_closer', status: '结单待审核', closeStatus: '待审核', extraPolicies: ['reject_close'], actions: ['reject_close'] },
  { role: 'production_closer', status: '结单待审核', closeStatus: '待审核', extraPolicies: ['approve_close'], actions: ['approve_close'] },
  { role: 'production_closer', status: '已结单', closeStatus: '已通过', extraPolicies: ['approve_close', 'reject_close'], actions: [] },
]) {
  test('production list returns record actions ' + JSON.stringify(scenario), async () => {
    const extraPolicies = (scenario as { extraPolicies?: string[] }).extraPolicies ?? []
    const closeStatus = (scenario as { closeStatus?: string }).closeStatus ?? null
    const visiblePolicies = [...policies, ...extraPolicies].filter((action) => action !== scenario.denied)
    const pool = { query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'current-user', name: '测试用户', user_id: 'user-1', acting_as_role: null, gray_enabled: true }] }
      if (sql.includes('FROM role_assignments') && !sql.includes('SELECT DISTINCT p.action_key')) return { rows: [{ code: scenario.role }] }
      if (sql.includes('SELECT DISTINCT p.action_key')) return { rows: visiblePolicies.map((action) => ({ action_key: 'production.' + action })) }
      if (sql.startsWith('SELECT COUNT(*)')) return { rows: [{ count: '1' }] }
      if (sql.includes('SELECT po.id, po.feishu_record_id')) return { rows: [{
        id: 'production-1', feishu_record_id: scenario.feishuRecordId ?? null, create_method: 'manual', order_type: '大货', workflow_status: scenario.status,
        salesperson_union_id: scenario.owner ?? 'current-user', handler_union_id: scenario.follower ?? 'current-user',
        close_status: closeStatus,
        payload_needs_cad_confirmation: scenario.needsCad === false ? 'false' : 'true',
        cad_result: null, sample_result: null, remake_result: null, shipped: null, void_status: null, contract_status: scenario.contract_status ?? null,
        contract_previously_issued: scenario.previouslyIssued ?? false, related_quote_ambiguous: scenario.ambiguous ?? false,
        labor_status: scenario.laborStatus ?? null, labor_review_submitted: scenario.reviewSubmitted ?? false,
        list_payload: {}, product_images: [], created_at: '2026-10-28T01:00:00Z',
      }] }
      return { rows: [] }
    } } as never
    const app = await buildApp(loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), pool)
    try {
      const response = await app.inject({ method: 'GET', url: '/api/production-workspace', headers: { cookie: 'test_session=session-test' } })
      assert.equal(response.statusCode, 200, response.body)
      assert.deepEqual(response.json().permissions.actions, visiblePolicies)
      assert.deepEqual(response.json().records[0].actions, scenario.actions)
    } finally { await app.close() }
  })
}
