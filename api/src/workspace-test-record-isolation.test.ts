import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import { loadConfig } from '../../shared/config.js'
import { TEST_RECORD_OWNER_UNION_ID as owner } from '../../shared/test-records.js'
import { testRecordListSql } from './test-record-scope.js'
import { applyProductionVisibility } from './production-order-access.js'
import { applyLaborVisibility, loadVisibleLaborRow, loadVisibleLaborRows } from './labor-workspace-access.js'
import { applyContractVisibility, loadVisibleContractRow, loadVisibleContractRows } from './contract-access.js'
import { registerProductionListRoutes } from './production-order-list-routes.js'
import { registerLaborListRoutes } from './labor-list-routes.js'
import { registerProductionOrderSaveRoute } from './production-order-save.js'
import { loadLaborListExportRows } from './labor-list-export-query.js'
import { saveLaborFields } from './labor-field-save.js'
import { registerLaborReaderExportRoute } from './labor-reader-export.js'

const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' })
const headers = { cookie: 'test_session=test' }
const id = '8dbd52ce-798c-4a92-9cf8-44a57bdf11e1'

test('test isolation applies before full-read and super-admin record visibility', () => {
  for (const [apply, alias] of [[applyProductionVisibility, 'po'], [applyLaborVisibility, 'pq'], [applyContractVisibility, 'pq']] as const) {
    for (const role of ['super_admin', 'workspace_reader', 'workspace_editor']) {
      const conditions: string[] = []
      apply(conditions, [], new Set([role]) as never, 'on-other-admin')
      assert.ok(conditions.includes(testRecordListSql(alias)), `${alias}/${role} must exclude test records`)
      const own: string[] = []
      apply(own, [], new Set([role]) as never, owner)
      assert.ok(!own.includes(testRecordListSql(alias)), 'the real owner retains direct detail access')
    }
  }
})

for (const [loadOne, loadMany, alias] of [[loadVisibleLaborRow, loadVisibleLaborRows, 'pq'], [loadVisibleContractRow, loadVisibleContractRows, 'pq']] as const) {
  test(`${alias} detail and selected export loaders isolate another admin`, async () => {
    const queries: string[] = []
    const pool = { query: async (sql: string) => { queries.push(sql); return { rows: [] } } } as never
    await loadOne(pool, id, new Set(['super_admin']), 'on-other-admin')
    await loadMany(pool, [id], new Set(['super_admin']), 'on-other-admin')
    assert.equal(queries.length, 2)
    assert.ok(queries.every(sql => sql.includes(testRecordListSql(alias))))
  })
}

for (const [url, alias] of [['/api/production-workspace', 'po'], ['/api/labor-fee-confirmations', 'pq'], ['/api/supplier-contracts', 'pq']] as const) {
  for (const unionId of ['on-other-admin', owner]) {
    test(`${url}: regular/test list, facets, totals and ids scope for ${unionId === owner ? 'owner' : 'another admin'}`, async t => {
      const queries: Array<{ sql: string; values: unknown[] }> = []
      const query = async (sql: string, values: unknown[] = []) => {
        queries.push({ sql, values })
        if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: unionId, user_id: 'user-id', name: '测试用户' }] }
        if (sql.includes('SELECT DISTINCT r.code')) return { rows: [{ code: 'super_admin' }] }
        if (sql.includes(' AS test_total')) {
          assert.ok(sql.includes(testRecordListSql(alias, 'test')))
          assert.ok(!values.includes('审核通过'), 'tab count ignores selected status')
          assert.ok(!values.includes('已变更'), 'tab count ignores selected contract status')
          return { rows: [{ test_total: '7' }] }
        }
        return { rows: [] }
      }
      const app = Fastify()
      t.after(() => app.close())
      await app.register(cookie)
      const pool = { query } as never
      await registerProductionListRoutes(app, config, pool)
      await registerLaborListRoutes(app, config, pool)
      for (const scope of ['', 'regular', 'test', 'wrong']) {
        queries.length = 0
        const response = await app.inject({ url: `${url}?scope=${scope}`, headers })
        const allowed = scope !== 'wrong' && (scope !== 'test' || unionId === owner)
        assert.equal(response.statusCode, allowed ? 200 : scope === 'wrong' ? 400 : 403, response.body)
        if (!allowed) continue
        const body = response.json()
        assert.equal(body.testTotal, unionId === owner ? 7 : undefined)
        const recordsQueries = queries.filter(({ sql }) => sql.includes('WHERE') && sql.includes(`${alias}.deleted_at`) && !sql.includes(' AS test_total'))
        assert.ok(recordsQueries.length >= 2)
        assert.ok(recordsQueries.every(({ sql }) => sql.includes(testRecordListSql(alias, scope))), 'records, counts and facets use one range')
        queries.length = 0
        const selected = await app.inject({ url: `${url}?scope=${scope}&idsOnly=true`, headers })
        assert.equal(selected.statusCode, 200, selected.body)
        const selectionQueries = queries.filter(({ sql }) => sql.includes(`${alias}.deleted_at`))
        assert.ok(selectionQueries.length)
        assert.ok(selectionQueries.every(({ sql }) => sql.includes(testRecordListSql(alias, scope))))
      }
      if (unionId === owner) {
        queries.length = 0
        const columnFilters = encodeURIComponent(JSON.stringify([{ field: 'sku', values: ['ABC'] }]))
        const category = alias === 'po' ? 'manual' : url.includes('labor-fee') ? 'legacy' : 'changed'
        const state = alias === 'po' ? 'view=void' : url.includes('labor-fee') ? 'status=审核通过' : 'status=已变更'
        const response = await app.inject({ url: `${url}?scope=test&query=GSR&category=${category}&${state}&columnFilters=${columnFilters}`, headers })
        assert.equal(response.statusCode, 200, response.body)
        const count = queries.find(({ sql }) => sql.includes(' AS test_total'))
        assert.ok(count?.values.includes('%ABC%'))
        assert.ok(count?.values.some(value => String(value).toLowerCase().includes('gsr')))
        assert.doesNotMatch(count!.sql, /po\.create_method = 'manual'|l\.legacy_labor_id IS NOT NULL/)
      }
    })
  }
}

test('production PATCH refuses a test row under lock even for another super admin', async t => {
  for (const unionId of ['on-other-admin', owner]) {
    const calls: string[] = []
    const query = async (sql: string) => {
      calls.push(sql)
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: unionId, user_id: 'user-id', name: '管理员' }] }
      if (sql.includes('SELECT DISTINCT r.code')) return { rows: [{ code: 'super_admin' }] }
      if (sql.includes('FOR UPDATE OF po')) return { rows: [{
        id, payload: { testRecordOwnerUnionId: owner }, create_method: 'manual',
        workflow_status: '待指派跟单员', salesperson_union_id: 'on-other-admin', handler_union_id: null,
        created_at: '2026-11-13T00:00:00Z',
      }] }
      return { rows: [] }
    }
    const app = Fastify()
    t.after(() => app.close())
    await app.register(cookie)
    await app.register(multipart)
    await registerProductionOrderSaveRoute(app, config, { query, connect: async () => ({ query, release() {} }) } as never)
    const response = await app.inject({ method: 'PATCH', url: `/api/production-workspace/${id}`, headers, payload: { mabangOrder: '0' } })
    assert.equal(response.statusCode, unionId === owner ? 200 : 404, response.body)
    assert.equal(calls.some(sql => sql.startsWith('UPDATE production_orders')), unionId === owner)
    assert.ok(calls.includes(unionId === owner ? 'COMMIT' : 'ROLLBACK'))
  }
})

test('labor field save rechecks a newly marked test row before contract authorization or writes', async () => {
  const calls: string[] = []
  let authorized = false
  const query = async (sql: string) => {
    calls.push(sql)
    if (sql.includes('FOR UPDATE OF pq, l')) return { rows: [{
      payload: { testRecordOwnerUnionId: owner }, labor_status: '审核通过', contract_status: '未下发',
      quoter_union_id: 'on-other-admin', final_price: '1', final_plate_fee: '0', version: 1,
    }] }
    return { rows: [] }
  }
  await assert.rejects(saveLaborFields({ connect: async () => ({ query, release() {} }) } as never, {
    session: { unionId: 'on-other-admin', userId: 'user' }, roles: new Set(['workspace_editor']),
    row: { id, production_quote_id: id } as never, fields: { 最终价格: '2' },
    authorizeLocked: async () => { authorized = true },
  }), /labor_status_changed/)
  assert.equal(authorized, false)
  assert.ok(calls.includes('ROLLBACK'))
  assert.ok(!calls.some(sql => sql.startsWith('UPDATE')))
})

test('reader full export defaults to regular records and rejects an unauthorized test scope before connection', async () => {
  const calls: string[] = []
  const query = async (sql: string) => {
    calls.push(sql)
    if (sql.includes('COUNT(*)')) return { rows: [{ total: '0' }] }
    return { rows: [] }
  }
  const pool = { connect: async () => ({ query, release() {} }) } as never
  const module = await import('./labor-list-export-query.js')
  for (const unionId of [owner, 'on-other-admin']) {
    calls.length = 0
    await assert.rejects(module.loadLaborListExportRows(pool, { roles: new Set(['labor_fee_reader']), unionId }), /labor_list_export_empty/)
    assert.ok(calls.find(sql => sql.includes('COUNT(*)'))?.includes(testRecordListSql('pq')))
  }
  calls.length = 0
  await assert.rejects(loadLaborListExportRows(pool, { roles: new Set(['labor_fee_reader']), unionId: 'on-other-admin', scope: 'test' } as never), /test_record_scope_forbidden/)
  assert.equal(calls.length, 0)
  await assert.rejects(loadLaborListExportRows(pool, { roles: new Set(['labor_fee_reader']), unionId: owner, scope: 'test' } as never), /labor_list_export_empty/)
  assert.ok(calls.find(sql => sql.includes('COUNT(*)'))?.includes(testRecordListSql('pq', 'test')))
})

test('selected reader export uses an explicit test range only for its real owner', async t => {
  for (const unionId of [owner, 'on-other-admin']) {
    const queries: string[] = []
    const query = async (sql: string) => {
      queries.push(sql)
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: unionId, user_id: 'user-id', name: '用户' }] }
      if (sql.includes('SELECT DISTINCT r.code')) return { rows: [{ code: 'labor_fee_reader' }] }
      return { rows: [] }
    }
    const app = Fastify()
    t.after(() => app.close())
    await app.register(cookie)
    await registerLaborReaderExportRoute(app, config, { query } as never)
    for (const scope of ['', 'test']) {
      queries.length = 0
      const result = await app.inject({
        method: 'POST', url: `/api/labor-fee-confirmations/reader-export?scope=${scope}`,
        headers, payload: { recordIds: [id] },
      })
      assert.equal(result.statusCode, 403)
      if (scope === 'test' && unionId !== owner) {
        assert.equal(result.json().error, 'test_record_scope_forbidden')
        assert.ok(!queries.some(sql => sql.includes('FROM labor_fee_confirmations l')))
      } else {
        const select = queries.find(sql => sql.includes('FROM labor_fee_confirmations l'))
        assert.ok(select?.includes(testRecordListSql('pq', scope)))
      }
    }
  }
})

test('purchaser fixed unassigned count always excludes test contracts', async t => {
  const queries: string[] = []
  const query = async (sql: string) => {
    queries.push(sql)
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on-buyer', user_id: 'buyer-id', name: '采购员' }] }
    if (sql.includes('SELECT DISTINCT r.code')) return { rows: [{ code: 'purchaser' }] }
    return { rows: [] }
  }
  const app = Fastify()
  t.after(() => app.close())
  await app.register(cookie)
  await registerLaborListRoutes(app, config, { query } as never)
  const response = await app.inject({ url: '/api/supplier-contracts', headers })
  assert.equal(response.statusCode, 200, response.body)
  const count = queries.find(sql => sql.startsWith('SELECT COUNT(*)::int AS unassigned_total'))
  assert.ok(count?.includes(testRecordListSql('pq')))
  assert.ok(!count?.includes(testRecordListSql('c')), 'contract payload is business data, not the test range')
})
