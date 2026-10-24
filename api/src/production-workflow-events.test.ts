import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { buildApp } from './app.js'
import { productionWorkflowEvents, productionWorkflowEventsSql, productionSourceSkipLaborSql } from './production-workflow-events.js'

test('timeline SQL isolates phases and uses the unique live authoritative quote', () => {
  const sql = productionWorkflowEventsSql('detail_order')
  assert.match(sql, /source.id = detail_order.source_production_order_id AND source.deleted_at IS NULL/)
  assert.match(sql, /THEN 'bulk'::text/)
  assert.match(sql, /source.feishu_record_id, 'sample'::text/)
  assert.match(sql, /COUNT\(\*\) = 1/)
  assert.match(sql, /pq.deleted_at IS NULL AND pq.production_order_id = event_order.id/)
  assert.match(sql, /NOT EXISTS[\s\S]*direct_pq.production_order_id = event_order.id/)
  assert.match(sql, /l.production_quote_id = eq.quote_id/)
  assert.match(sql, /c.production_quote_id = eq.quote_id AND c.deleted_at IS NULL/)
  assert.doesNotMatch(sql, /production_order_id[^\n]*\bOR\b/)
  assert.match(sql, /before_value->>'status' IN \('未下发', '已变更'\) AND a.after_value->>'status' = '已下发'/)
  assert.match(sql, /event.after_value->>'cad_result'/)
  assert.match(sql, /event.after_value->>'remake_result'/)
  assert.match(sql, /ORDER BY event.created_at ASC, event.event_id ASC/)
  assert.match(productionSourceSkipLaborSql('detail_order'), /source.payload->>'skipLaborConfirmation'/)
})

test('timeline projection preserves phase and outcome facts without exposing arbitrary audit data', () => {
  const facts = { action: 'production_order.confirm_cad', createdAt: '2026-10-24T08:00:00Z', phase: 'sample', cadResult: '作废', afterStatus: '待确认作废' }
  const [event] = productionWorkflowEvents([null, {}, { action: 'x', createdAt: 'invalid' }, { ...facts, secret: 'never-expose', after_value: { token: 'never-expose' } }])
  assert.equal(event.phase, 'sample')
  assert.equal(event.cadResult, '作废')
  assert.equal(event.afterStatus, '待确认作废')
  assert.equal(event.actorUnionId, null)
  assert.equal('secret' in event, false)
  assert.equal('after_value' in event, false)
  assert.equal(productionWorkflowEvents([facts]).length, 1)
  assert.deepEqual(productionWorkflowEvents(null), [])
  assert.equal(productionWorkflowEvents([{ ...facts, phase: 'other' }])[0].phase, undefined)
})

test('production detail wires filtered events and independent source labor choice', async () => {
  let detailSql = ''
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'test-admin', user_id: 'admin-id', name: '管理员' }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'super_admin' }] }
      if (sql.includes('SELECT DISTINCT p.action_key')) return { rows: [] }
      if (sql.includes('SELECT po.id, po.feishu_record_id')) {
        detailSql = sql
        return { rows: [{
          id: 'order-1', create_method: 'sample_to_bulk', order_type: '大货',
          workflow_status: '待合同下单', payload: { skipLaborConfirmation: true },
          source_skip_labor_confirmation: false, source_production_order_id: 'source-1',
          workflow_events: [{ action: 'production_order.confirm_remake', phase: 'sample', createdAt: '2026-10-24T08:00:00Z', remakeResult: '确认退货', afterStatus: '已作废', extra: 'private' }],
        }] }
      }
      return { rows: [] }
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  try {
    const response = await app.inject({ method: 'GET', url: '/api/production-workspace/order-1', headers: { cookie: 'test_session=test' } })
    assert.equal(response.statusCode, 200)
    const body = response.json()
    assert.equal(body.sourceSkipLaborConfirmation, false)
    assert.equal(body.workflowEvents[0].phase, 'sample')
    assert.equal(body.workflowEvents[0].remakeResult, '确认退货')
    assert.equal(body.workflowEvents[0].afterStatus, '已作废')
    assert.equal(body.workflowEvents[0].extra, undefined)
    assert.ok(detailSql.includes(productionWorkflowEventsSql('po')))
    assert.ok(detailSql.includes(productionSourceSkipLaborSql('po')))
  } finally {
    await app.close()
  }
})
