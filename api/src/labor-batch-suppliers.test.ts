import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerLaborBatchSupplierRoutes } from './labor-batch-suppliers.js'

type FixtureOptions = {
  authenticated?: boolean
  roles?: string[]
  policyAllowed?: boolean
  rosterRows?: Array<Record<string, unknown>>
}

async function fixture(t: test.TestContext, options: FixtureOptions = {}) {
  const state = {
    authenticated: options.authenticated ?? true,
    roles: options.roles ?? ['boss'],
    policyAllowed: options.policyAllowed ?? true,
    rosterRows: options.rosterRows ?? [],
  }
  const query = async (sql: string) => {
    if (sql.includes('FROM auth_sessions')) {
      return {
        rows: state.authenticated
          ? [{ union_id: 'on-user', user_id: 'user-id', name: '操作人', avatar_url: null, acting_as_role: null, gray_enabled: true }]
          : [],
      }
    }
    if (sql.includes('SELECT DISTINCT r.code')) {
      return {
        rows: state.roles.map((code) => ({ code, workspace: 'labor' })),
      }
    }
    if (sql.includes('FROM reference_records r')) return { rows: state.rosterRows }
    throw new Error(`Unexpected query: ${sql}`)
  }
  const app = Fastify()
  await app.register(cookie)
  await registerLaborBatchSupplierRoutes(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'probe' }), { query } as unknown as Pool)
  t.after(() => app.close())
  return {
    state,
    request: () => app.inject({ method: 'GET', url: '/api/labor-fee-confirmations/batch/suppliers', headers: { cookie: 'probe=session' } }),
  }
}

test('batch supplier candidates require the same authenticated batch-edit checks and return valid names only', async (t) => {
  const f = await fixture(t, {
    roles: ['boss'],
    rosterRows: [
      { payload: { fields: { 供应商名称: '供应商甲', 采购员: 'on-buyer' } }, purchaser_union_id: 'on-buyer', purchaser_name: '采购员甲' },
      { payload: { fields: { 供应商名称: '供应商甲', 采购员: 'on-buyer' } }, purchaser_union_id: 'on-buyer', purchaser_name: '采购员甲' },
      { payload: { fields: { 供应商名称: '冲突供应商', 采购员: 'on-a' } }, purchaser_union_id: 'on-a', purchaser_name: '采购员甲' },
      { payload: { fields: { 供应商名称: '冲突供应商', 采购员: 'on-b' } }, purchaser_union_id: 'on-b', purchaser_name: '采购员乙' },
    ],
  })
  const response = await f.request()
  assert.equal(response.statusCode, 200, response.body)
  assert.deepEqual(response.json(), { suppliers: [{ name: '供应商甲' }] })
})

test('batch supplier candidates reject anonymous and non-editable labor users', async (t) => {
  const anonymous = await fixture(t, { authenticated: false })
  assert.equal((await anonymous.request()).statusCode, 401)

  const reader = await fixture(t, { roles: ['labor_fee_reader'] })
  const response = await reader.request()
  assert.equal(response.statusCode, 403)
  assert.equal(response.json().error, 'labor_batch_final_results_forbidden')
})

test('batch supplier candidates return an empty list when the valid roster is empty', async (t) => {
  const f = await fixture(t, { roles: ['boss'], rosterRows: [] })
  const response = await f.request()
  assert.equal(response.statusCode, 200, response.body)
  assert.deepEqual(response.json(), { suppliers: [] })
})
