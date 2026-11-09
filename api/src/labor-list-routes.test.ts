import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { loadConfig } from '../../shared/config.js'
import { registerLaborListRoutes } from './labor-list-routes.js'

async function requestLabor(query: string, listRows: unknown[] = []) {
  const captured: Array<{ sql: string; params: unknown[] }> = []
  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      captured.push({ sql, params })
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on-admin', name: '管理员', user_id: 'admin-id', acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'super_admin' }] }
      if (sql.startsWith('SELECT l.id,')) return { rows: listRows }
      if (sql.includes('AS bulk') && sql.includes('AS sample') && sql.includes('AS legacy')) return { rows: [{ bulk: 2, sample: 3, legacy: 4 }] }
      if (sql.includes('GROUP BY pq.labor_status')) {
        return /NULLIF\(BTRIM\(l\.legacy_labor_id\), ''\) IS NULL AND/.test(sql)
          ? { rows: [{ status: '审核通过', total: 2 }, { status: '报价处理', total: 1 }] }
          : { rows: [{ status: '审核通过', total: 5 }, { status: '报价处理', total: 5 }] }
      }
      if (sql.includes('SELECT COUNT(*)::text AS total')) {
        const where = sql.slice(sql.lastIndexOf('WHERE'))
        if (/pq\.labor_status = \$\d+/.test(where) && /legacy_labor_id/.test(where)) return { rows: [{ total: '1' }] }
        if (/pq\.labor_status = \$\d+/.test(where)) return { rows: [{ total: '3' }] }
        if (/legacy_labor_id/.test(where)) return { rows: [{ total: '2' }] }
        return { rows: [{ total: '10' }] }
      }
      return { rows: [] }
    },
  } as never
  const app = Fastify()
  await app.register(cookie)
  const config = loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8793', AUTH_SESSION_COOKIE: 'test_session' })
  await registerLaborListRoutes(app, config, pool)
  try {
    const response = await app.inject({ method: 'GET', url: `/api/labor-fee-confirmations${query}`, headers: { cookie: 'test_session=session-test' } })
    return { response, captured }
  } finally {
    await app.close()
  }
}

test('labor list returns supplier note text and accepts its filter and sort', async () => {
  const filters = encodeURIComponent(JSON.stringify([{ field: 'supplierNotes', values: ['保留字样'] }]))
  const { response, captured } = await requestLabor(`?columnFilters=${filters}&sortField=supplierNotes&sortDirection=asc`, [{
    id: 'note-row', fields: {}, list_supplier_notes: '报价保留字样\n工费保留字样',
  }])
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(response.json().records[0].supplierNotes, '报价保留字样\n工费保留字样')
  const list = captured.find(({ sql }) => sql.startsWith('SELECT l.id,'))
  assert.ok(list)
  assert.match(list.sql, /AS list_supplier_notes/)
  assert.match(list.sql, /ORDER BY COALESCE\(\(/)
  assert.match(list.sql, /ASC NULLS LAST/)
  assert.ok(list.params.includes('%保留字样%'))
  assert.match(list.sql, /pq\.deleted_at IS NULL/)
  assert.match(list.sql, /l\.deleted_at IS NULL/)
})

test('labor list returns its own creation and update times and supports Beijing date filtering and sorting', async () => {
  for (const field of ['createdAt', 'updatedAt']) {
    const filters = encodeURIComponent(JSON.stringify([{ field, values: ['2026-11-07'], operator: 'onOrAfter' }]))
    const { response, captured } = await requestLabor(`?columnFilters=${filters}&sortField=${field}&sortDirection=asc`, [
      { id: 'time-row', fields: {}, created_at: '2026-11-01T01:02:03Z', updated_at: '2026-11-07T08:12:34Z' },
      { id: 'empty-time-row', fields: {}, created_at: null, updated_at: null },
    ])
    assert.equal(response.statusCode, 200, response.body)
    const records = response.json().records
    assert.equal(records[0].createdAt, '2026-11-01T01:02:03Z')
    assert.equal(records[0].updatedAt, '2026-11-07T08:12:34Z')
    assert.equal(records[1].createdAt, null)
    assert.equal(records[1].updatedAt, null)
    const list = captured.find(({ sql }) => sql.startsWith('SELECT l.id,'))
    assert.ok(list)
    const column = field === 'createdAt' ? 'created_at' : 'updated_at'
    assert.ok(list.sql.includes(`l.${column} AT TIME ZONE 'Asia/Shanghai'`))
    assert.ok(list.sql.includes(`ORDER BY l.${column} ASC NULLS LAST`))
  }
})

test('contract entry time cursor preserves PostgreSQL timestamp precision', () => {
  const source = fs.readFileSync(new URL('./labor-list-routes.ts', import.meta.url), 'utf8')
  assert.match(source, /\(\$\{ownerConfirmedAtSql\}\)::text AS owner_confirmed_at/)
  assert.match(source, /lastTime: lastRow\?\.owner_confirmed_at/)
})

test('contract list uses the same purchaser visibility as detail and export', () => {
  const source = fs.readFileSync(new URL('./labor-list-routes.ts', import.meta.url), 'utf8')
  assert.match(source, /applyContractVisibility\(conditions, values, roles, session\.unionId\)/)
  assert.doesNotMatch(source, /roles\.has\('purchaser'\) && !roles\.has\('super_admin'\)/)
})

test('labor and contract list routes live in labor-list-routes and register before workspace routes', () => {
  const listSource = fs.readFileSync(new URL('./labor-list-routes.ts', import.meta.url), 'utf8')
  const appSource = fs.readFileSync(new URL('./app.ts', import.meta.url), 'utf8')
  const workspaceSource = fs.readFileSync(new URL('./new-quote-workspaces.ts', import.meta.url), 'utf8')
  assert.match(listSource, /app\.get<\{ Querystring: WorkspaceListQuery \}>\('\/api\/labor-fee-confirmations'/)
  assert.match(listSource, /app\.get<\{ Querystring: WorkspaceListQuery \}>\('\/api\/supplier-contracts'/)
  const listRegister = appSource.indexOf('await registerLaborListRoutes')
  const contractRegister = appSource.indexOf('await registerContractRoutes')
  const workspaceRegister = appSource.indexOf('await registerNewQuoteWorkspaceRoutes')
  assert.ok(listRegister >= 0 && contractRegister > listRegister && workspaceRegister > contractRegister)
  assert.doesNotMatch(workspaceSource, /app\.get<\{ Querystring:[^>]*>\('\/api\/labor-fee-confirmations'/)
  assert.doesNotMatch(workspaceSource, /\/api\/supplier-contracts/)
})

test('labor list summary counts ignore the selected status filter', () => {
  const source = fs.readFileSync(new URL('./labor-list-routes.ts', import.meta.url), 'utf8')
  assert.match(source, /buildStatusWheres/)
  assert.match(source, /summaryWhere/)
  assert.match(source, /summaryFromCounts/)
  assert.match(source, /GROUP BY pq\.labor_status/)
  assert.match(source, /GROUP BY \$\{effectiveContractStatusSql\}/)
  assert.match(source, /summaryFromContractCounts/)
  assert.match(source, /CONTRACT_WORKSPACE_VISIBLE_SQL/)
  assert.doesNotMatch(source, /summary\(records, 'laborStatus'\)/)
})

test('labor total and category facets ignore selected category and status while status counts follow category', async () => {
  const filters = encodeURIComponent(JSON.stringify([{ field: 'sku', values: ['ABC'] }]))
  const variants = [
    '',
    '?category=bulk',
    '?status=审核通过',
    `?query=GSR&columnFilters=${filters}&category=bulk&status=审核通过`,
  ]

  for (const query of variants) {
    const { response, captured } = await requestLabor(query)
    assert.equal(response.statusCode, 200, response.body)
    const summary = response.json().summary
    assert.equal(summary.total, 10)
    assert.deepEqual(summary.byCategory, { bulk: 2, sample: 3, legacy: 4 })

    const allCount = captured.find(({ sql }) => sql.includes('SELECT COUNT(*)::text AS total') && !/legacy_labor_id/.test(sql.slice(sql.lastIndexOf('WHERE'))) && !/pq\.labor_status = \$\d+/.test(sql.slice(sql.lastIndexOf('WHERE'))))
    const categoryCount = captured.find(({ sql }) => sql.includes('AS bulk') && sql.includes('AS sample') && sql.includes('AS legacy'))
    const statusCount = captured.find(({ sql }) => sql.includes('GROUP BY pq.labor_status'))
    assert.ok(allCount)
    assert.ok(categoryCount)
    assert.ok(statusCount)
    for (const facet of [allCount, categoryCount]) {
      assert.doesNotMatch(facet.sql.slice(facet.sql.lastIndexOf('WHERE')), /legacy_labor_id/)
      assert.doesNotMatch(facet.sql.slice(facet.sql.lastIndexOf('WHERE')), /pq\.labor_status = \$\d+/)
      if (query.includes('GSR')) assert.equal(facet.params.includes('%gsr%'), true, `${facet.sql}\n${JSON.stringify(facet.params)}`)
      if (query.includes('columnFilters')) assert.equal(facet.params.includes('%ABC%'), true, `${facet.sql}\n${JSON.stringify(facet.params)}`)
    }
    assert.equal(/legacy_labor_id/.test(statusCount.sql.slice(statusCount.sql.lastIndexOf('WHERE'))), query.includes('category=bulk'))
    assert.doesNotMatch(statusCount.sql.slice(statusCount.sql.lastIndexOf('WHERE')), /pq\.labor_status = \$\d+/)
    assert.equal(statusCount.params.some((value) => value === '审核通过'), false)
  }
})

test('labor and contract list keyset binds do not mutate COUNT values', () => {
  const source = fs.readFileSync(new URL('./labor-list-routes.ts', import.meta.url), 'utf8')
  assert.match(source, /withListKeyset/)
  assert.match(source, /listValues\.push\(pageSize, offset\)/)
  assert.match(source, /WHERE \$\{listWhere\}`, values\)/)
  assert.doesNotMatch(source, /addValue: \(value\) => \{ values\.push/)
})

test('老板审核 list puts urgent rows first and turns off keyset', () => {
  const source = fs.readFileSync(new URL('./labor-list-routes.ts', import.meta.url), 'utf8')
  assert.match(source, /urgentFirst = !sortField && \(status === '老板审核' \|\| !status\)/)
  assert.match(source, /\(l\.urgent_at IS NULL\) ASC, l\.urgent_at DESC/)
  assert.match(source, /useKeyset = Boolean\(cursor\) && !sortField && !urgentFirst/)
})

test('labor and contract list rows select list_production_requirements', () => {
  const source = fs.readFileSync(new URL('./labor-list-routes.ts', import.meta.url), 'utf8')
  assert.match(source, /laborListRequirementsSql\} AS list_production_requirements/)
  assert.equal((source.match(/laborListRequirementsSql\} AS list_production_requirements/g) ?? []).length, 2)
})

test('labor and contract lists reject invalid filters and sort fields with dedicated error codes', () => {
  const source = fs.readFileSync(new URL('./labor-list-routes.ts', import.meta.url), 'utf8')
  assert.match(source, /invalid_labor_column_filters/)
  assert.match(source, /invalid_labor_sort_field/)
  assert.match(source, /invalid_contract_column_filters/)
  assert.match(source, /invalid_contract_sort_field/)
  assert.match(source, /invalid_labor_status/)
  assert.match(source, /invalid_labor_category/)
  assert.match(source, /laborCategorySql\.bulk/)
  assert.match(source, /laborCategorySql\.sample/)
  assert.match(source, /laborCategorySql\.legacy/)
  assert.match(source, /invalid_contract_status/)
  assert.match(source, /labor_list_unavailable/)
  assert.match(source, /contract_list_unavailable/)
  assert.match(source, /loadSelectColumnFilterFields/)
  assert.match(source, /parseListPage/)
})

test('labor field save and actions notify after COMMIT, not inside applyLaborAction', () => {
  const source = ['new-quote-workspaces.ts', 'labor-workspace-action-routes.ts']
    .map((file) => fs.readFileSync(new URL(`./${file}`, import.meta.url), 'utf8')).join('\n')
  assert.match(source, /await client\.query\('COMMIT'\)/)
  assert.match(source, /notifyLaborResult/)
  assert.match(source, /notifyLaborSuccess/)
  assert.match(source, /enqueueLaborUrgentNotifications/)
  assert.match(source, /labor_urgent_too_soon/)
  assert.match(source, /purchaserUnionId/)
  assert.match(source, /supplierName/)
  assert.match(source, /contractActionUrl/)
  assert.match(source, /contractEntityUrl/)
  assert.match(source, /action: `batch\.\$\{action\}`/)
  assert.match(source, /results\.map\(\(\{ recordId, ok: itemOk, status, error/)
  const actionsSource = fs.readFileSync(new URL('./labor-actions.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(actionsSource, /notifyLaborResult/)
  assert.doesNotMatch(actionsSource, /notifyLaborSuccess/)
  assert.doesNotMatch(actionsSource, /writeNotification/)
})
