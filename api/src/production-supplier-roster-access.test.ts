import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerProductionListRoutes } from './production-order-list-routes.js'

const keys: Record<string, string[]> = {
  sales: ['workspace.access', 'production.order.edit_sales'],
  order_follower: ['workspace.access', 'production.order.edit_follower', 'production.confirm_supplier'],
  design_dev: ['workspace.access', 'production.order.edit_sales', 'production.order.edit_follower', 'production.confirm_supplier'],
  production_reader: ['workspace.access'],
  super_admin: ['workspace.access', 'production.order.edit_sales', 'production.order.edit_follower'],
}

async function fixture(t: test.TestContext, roles: string[], denied: string[] = []) {
  const state = { own: true, rosterReads: 0, actingAsRole: null as string | null }
  const query = async (sql: string, values: unknown[] = []) => {
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'person', user_id: 'user', gray_enabled: true, acting_as_role: state.actingAsRole }] }
    if (sql.includes('SELECT p.role_code')) return { rows: keys[String(values[1])]?.includes(String(values[2])) && !denied.includes(String(values[2])) ? [{ role_code: values[1] }] : [] }
    if (sql.includes('SELECT DISTINCT r.code')) return { rows: roles.map(code => ({ code })) }
    if (sql.includes('SELECT DISTINCT p.action_key')) {
      const requested = values[0] === 'production' ? [String(values[1])] : roles
      return { rows: [...new Set(requested.flatMap(role => keys[role] ?? []))].filter(key => !denied.includes(key)).map(action_key => ({ action_key })) }
    }
    if (sql.includes('SELECT DISTINCT deny.action_key')) return { rows: denied.map(action_key => ({ action_key })) }
    if (sql.includes('FROM production_orders po')) return { rows: state.own ? [{ salesperson_union_id: 'person', handler_union_id: 'person' }] : [] }
    if (sql.includes('FROM reference_records r')) {
      state.rosterReads++
      return { rows: [{ payload: { fields: { 供应商名称: '测试供应商' } }, purchaser_union_id: 'buyer', purchaser_name: '采购员' }] }
    }
    throw new Error('Unexpected roster test query: ' + sql)
  }
  const app = Fastify()
  await app.register(cookie)
  await registerProductionListRoutes(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'probe' }), { query } as unknown as Pool)
  t.after(() => app.close())
  const request = () => app.inject({ method: 'GET', url: '/api/production-workspace/suppliers', headers: { cookie: 'probe=test' } })
  return { state, request }
}

for (const roles of [['sales', 'design_dev', 'production_reader'], ['sales', 'order_follower'], ['sales']]) {
  test(`${roles.join('+')}: own same-person supplier choices work and reassignment removes access`, async t => {
    const f = await fixture(t, roles)
    const response = await f.request()
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(response.json().suppliers[0].name, '测试供应商')
    f.state.own = false
    const reassigned = await f.request()
    assert.equal(reassigned.statusCode, 403, reassigned.body)
    assert.equal(f.state.rosterReads, 1)
  })
}

test('explicit follower editing denial still rejects same-person supplier choices', async t => {
  for (const roles of [['sales'], ['sales', 'design_dev', 'production_reader']]) {
    const f = await fixture(t, roles, ['production.order.edit_follower'])
    assert.equal((await f.request()).statusCode, 403)
    assert.equal(f.state.rosterReads, 0)
  }
})

test('single current sales identity follows its published counterpart policy', async t => {
  const f = await fixture(t, ['sales', 'design_dev', 'production_reader'])
  f.state.actingAsRole = 'sales'
  assert.equal((await f.request()).statusCode, 200)
  f.state.own = false
  assert.equal((await f.request()).statusCode, 403)
})

test('read-only identity cannot borrow same-person editing while existing roster readers remain compatible', async t => {
  const mixedReader = await fixture(t, ['sales', 'production_reader'])
  assert.equal((await mixedReader.request()).statusCode, 403)
  assert.equal(mixedReader.state.rosterReads, 0)
  for (const roles of [['order_follower'], ['super_admin'], ['production_reader']]) {
    const f = await fixture(t, roles)
    f.state.own = false
    assert.equal((await f.request()).statusCode, 200)
  }
})
