import assert from 'node:assert/strict'
import test from 'node:test'
import { buildApp } from './app.js'
import { loadConfig } from '../../shared/config.js'
import { productionPushedAtSql, productionDefaultOrderSql, productionFollowerOrderSql, productionRoleDefaultOrderSql } from './production-pushed-at.js'
import { productionColumnFilterExpressions, productionListFromSqlFor } from './production-order-list-query.js'
import { productionCustomExportCells, productionCustomExportSource } from './production-custom-export-values.js'
import { createProductionCustomExportWorkbook } from './production-custom-export-workbook.js'
import ExcelJS from 'exceljs'

test('assignment time sort/filter load only assignment history and preserve timestamp type', () => {
  assert.equal(productionColumnFilterExpressions.pushedAt.type, 'date')
  assert.equal(productionColumnFilterExpressions.pushedAt.expression, productionPushedAtSql)
  assert.match(productionListFromSqlFor(productionPushedAtSql), /MIN\(CASE WHEN a.action = 'production_order.assignment_time_backfill'/)
  assert.doesNotMatch(productionListFromSqlFor(productionPushedAtSql), /current_pq|labor_fee_confirmations|supplier_contracts/)
  assert.doesNotMatch(productionPushedAtSql, /updated_at|notification|outbox|source_production_order_id/)
})

test('production endpoint orders before pagination; manual sorting overrides and clearing restores default', async () => {
  const captured: string[] = []
  const pool = { query: async (sql: string) => {
    captured.push(sql)
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_admin', name: '管理员', user_id: 'admin-id', acting_as_role: null }] }
    if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'super_admin' }] }
    if (sql.includes('SELECT po.id, po.feishu_record_id')) return { rows: [{ id: 'order', create_method: 'manual', pushed_at: new Date('2026-11-12T02:03:04Z') }] }
    if (sql.includes('SELECT COUNT(*)')) return { rows: [{ count: '0' }] }
    return { rows: [] }
  } } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  try {
    for (const [suffix, expected] of [
      ['', productionDefaultOrderSql], ['&sortField=createdAt&sortDirection=asc', 'po.created_at ASC NULLS LAST, po.id ASC'],
      ['&sortField=pushedAt&sortDirection=asc', `${productionPushedAtSql} ASC NULLS LAST, po.id ASC`], ['', productionDefaultOrderSql],
    ]) {
      captured.length = 0
      const response = await app.inject({ method: 'GET', url: `/api/production-workspace?view=all&page=2&pageSize=10${suffix}`, headers: { cookie: 'test_session=test' } })
      assert.equal(response.statusCode, 200, response.body)
      assert.equal(response.json().records[0].pushedAt, '2026-11-12T02:03:04.000Z')
      const sql = captured.find(value => value.includes('SELECT po.id, po.feishu_record_id'))!
      assert.ok(sql.includes(`ORDER BY ${expected.replace(/\bpushed_at\b/g, productionPushedAtSql)}\n          LIMIT`), sql)
      assert.ok(sql.includes('AS pushed_at'))
    }
    captured.length = 0
    const filters = encodeURIComponent(JSON.stringify([{ field: 'pushedAt', operator: 'between', values: ['2026-11-12', '2026-11-13'] }]))
    const filtered = await app.inject({ method: 'GET', url: `/api/production-workspace?columnFilters=${filters}`, headers: { cookie: 'test_session=test' } })
    assert.equal(filtered.statusCode, 200, filtered.body)
    const totalSql = captured.find(sql => sql.startsWith('SELECT COUNT(*)::text AS count'))!
    assert.ok(totalSql.includes('production_push_order ON'))
    assert.ok(totalSql.includes(`${productionPushedAtSql}::date BETWEEN`))
    for (const empty of ['empty', 'not_empty']) {
      for (const idsOnly of [false, true]) {
        captured.length = 0
        const query = new URLSearchParams({ columnFilters: JSON.stringify([{ field: 'pushedAt', values: [], empty }]), ...(idsOnly ? { idsOnly: 'true' } : {}) })
        const response = await app.inject({ method: 'GET', url: `/api/production-workspace?${query}`, headers: { cookie: 'test_session=test' } })
        assert.equal(response.statusCode, 200, response.body)
        const matches = captured.filter(sql => sql.includes(`${productionPushedAtSql} IS NOT NULL`))
        assert.ok(matches.length > 0, 'listing and selection must apply the empty predicate')
        for (const sql of matches) assert.ok(sql.includes('production_push_order ON'), sql)
      }
    }
  } finally { await app.close() }
})

test('custom export writes push time to seconds in Beijing and leaves missing history blank', async () => {
  const rows: string[][] = []
  for (const [value, expected] of [['2026-11-12T02:03:04Z', '2026-11-12 10:03:04'], [null, '']] as const) {
    const source = productionCustomExportSource({ id: 'order', pushed_at: value })
    assert.deepEqual(productionCustomExportCells(source, ['pushedAt'], { canSeeSupplier: true, canSeeConfirmedLaborFee: true }), [expected])
    rows.push([expected])
  }
  const output = await createProductionCustomExportWorkbook({ fields: ['pushedAt'], headers: ['业务指派跟单时间'], rows, loadAttachment: async () => null })
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(output.buffer)
  const sheet = workbook.getWorksheet('生产单')!
  assert.equal(sheet.getCell('A1').value, '业务指派跟单时间')
  assert.equal(sheet.getCell('A2').value, '2026-11-12 10:03:04')
  assert.ok(sheet.getCell('A3').value == null || sheet.getCell('A3').value === '')
})


test('role default order respects follower identity, owners, other identities and personal views', () => {
  for (const roles of [[], ['sales'], ['design_dev'], ['super_admin'], ['production_reader'], ['quoter'], ['sales', 'order_follower'], ['design_dev', 'order_follower'], ['super_admin', 'order_follower'], ['quoter', 'order_follower']]) {
    assert.equal(productionRoleDefaultOrderSql(new Set(roles)), productionDefaultOrderSql, roles.join(','))
  }
  assert.equal(productionRoleDefaultOrderSql(new Set(['order_follower'])), productionFollowerOrderSql)
  assert.equal(productionRoleDefaultOrderSql(new Set(['order_follower']), true), productionDefaultOrderSql)
})


test('list API applies each working identity before pagination and exempts personal ordering', async () => {
  let assigned: string[] = ['sales']
  let acting: string | null = null
  let listSql = ''
  const pool = { query: async (sql: string) => {
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on-user', user_id: 'user-id', acting_as_role: acting, gray_enabled: true }] }
    if (sql.includes('FROM role_assignments')) return { rows: assigned.map(code => ({ code })) }
    if (sql.includes('FROM permission_policies p')) return { rows: acting ? [{ role_code: acting }] : [] }
    if (sql.includes('SELECT po.id, po.feishu_record_id')) { listSql = sql; return { rows: [] } }
    return { rows: [] }
  } } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  try {
    for (const roles of [['sales'], ['order_follower'], ['design_dev'], ['super_admin'], ['production_reader'], ['quoter'], ['sales', 'order_follower'], ['quoter', 'order_follower']]) {
      assigned = roles
      for (const view of ['all', 'assign', 'supplier']) {
        for (const suffix of ['', '&sortScope=personal', '&sortScope=personal&sortField=createdAt&sortDirection=asc']) {
          const response = await app.inject({ method: 'GET', url: `/api/production-workspace?view=${view}&page=2&pageSize=10${suffix}`, headers: { cookie: 'test_session=test' } })
          assert.equal(response.statusCode, 200, response.body)
          const expected = suffix.includes('sortField') ? 'po.created_at ASC NULLS LAST, po.id ASC'
            : suffix ? productionDefaultOrderSql : roles.length === 1 && roles[0] === 'order_follower' ? productionFollowerOrderSql : productionDefaultOrderSql
          assert.ok(listSql.includes(`ORDER BY ${expected.replace(/\bpushed_at\b/g, productionPushedAtSql)}\n          LIMIT`), roles + ':' + suffix)
        }
      }
    }
    assigned = ['sales', 'order_follower', 'design_dev']
    for (const role of assigned) {
      acting = role
      const response = await app.inject({ method: 'GET', url: '/api/production-workspace', headers: { cookie: 'test_session=test' } })
      assert.equal(response.statusCode, 200, response.body)
      const expectedRoleOrder = (role === 'order_follower' ? productionFollowerOrderSql : productionDefaultOrderSql).replace(/\bpushed_at\b/g, productionPushedAtSql)
      assert.ok(listSql.includes(`ORDER BY ${expectedRoleOrder}\n          LIMIT`), role)
    }
  } finally { await app.close() }
})
