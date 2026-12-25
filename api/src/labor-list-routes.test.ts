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
      if (sql.startsWith('WITH paged_labors AS (')) return { rows: listRows }
      if (sql.includes('WITH list_facets AS MATERIALIZED')) {
        const inCategory = sql.includes('AS in_category') && !sql.includes('TRUE AS in_category')
        return { rows: [
          { status: '审核通过', in_category: true, total: inCategory ? 2 : 5, bulk: 1, sample: 2, legacy: 2, bitable: 1 },
          { status: '报价处理', in_category: true, total: inCategory ? 1 : 5, bulk: 1, sample: 1, legacy: 2, bitable: 2 },
          ...(inCategory ? [{ status: '审核通过', in_category: false, total: 7, bulk: 0, sample: 0, legacy: 0 }] : []),
        ] }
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
  const list = captured.find(({ sql }) => sql.startsWith('WITH paged_labors AS ('))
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
    const list = captured.find(({ sql }) => sql.startsWith('WITH paged_labors AS ('))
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
  assert.match(source, /statusSql: laborListStatusSql/)
  assert.match(source, /statusSql: effectiveContractStatusSql/)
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
    assert.deepEqual(summary.byCategory, { bulk: 2, sample: 3, legacy: 4, bitable: 3, closed: 0, voided: 0 })

    const counts = captured.find(({ sql }) => sql.includes('WITH list_facets AS MATERIALIZED'))
    assert.ok(counts)
    const predicate = counts.sql.slice(counts.sql.lastIndexOf('WHERE'), counts.sql.indexOf(')\n     SELECT status'))
    assert.doesNotMatch(predicate, /legacy_labor_id|pq\.labor_status = \$\d+/)
    assert.equal(counts.sql.includes('SELECT status, bulk AS in_category'), query.includes('category=bulk'))
    assert.equal(counts.params.includes('审核通过'), false)
    assert.deepEqual(summary.byStatus, query.includes('category=bulk') ? { 审核通过: 2, 报价处理: 1 } : { 审核通过: 5, 报价处理: 5 })
    if (query.includes('GSR')) assert.ok(counts.params.includes('%gsr%'))
    if (query.includes('columnFilters')) assert.ok(counts.params.includes('%ABC%'))
  }
})

test('Bitable source category filters rows and uses the same exact source predicate for counts', async () => {
  const { response, captured } = await requestLabor('?category=bitable&status=审核通过')
  assert.equal(response.statusCode, 200, response.body)
  assert.deepEqual(response.json().summary.byCategory, { bulk: 2, sample: 3, legacy: 4, bitable: 3, closed: 0, voided: 0 })

  const list = captured.find(({ sql }) => sql.startsWith('WITH paged_labors AS ('))
  assert.ok(list)
  assert.ok(list.sql.includes('aibj_trim_identity(pq.feishu_record_id)'))
  assert.ok(list.sql.includes("pq.payload #>> '{source,increase_sync_target}', '') = 'feishu'"))

  const counts = captured.find(({ sql }) => sql.includes('WITH list_facets AS MATERIALIZED'))
  assert.ok(counts)
  assert.ok(counts.sql.includes('SELECT status, bitable AS in_category'))
  assert.equal(counts.params.includes('审核通过'), false)
  assert.deepEqual(response.json().summary.byStatus, { 审核通过: 2, 报价处理: 1 })
})

test('labor and contract list keyset binds do not mutate COUNT values', () => {
  const source = fs.readFileSync(new URL('./labor-list-routes.ts', import.meta.url), 'utf8')
  assert.match(source, /withListKeyset/)
  assert.match(source, /listValues\.push\(pageSize, offset\)/)
  assert.match(source, /where: categoryWhere, values: categoryValues/)
  assert.match(source, /where: summaryWhere, values: summaryValues/)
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

test('labor and contract list rows return the saved order type for display', () => {
  const source = fs.readFileSync(new URL('./labor-list-routes.ts', import.meta.url), 'utf8')
  assert.match(source, /laborOrderTypeSql\} AS list_order_type/)
  assert.equal((source.match(/laborOrderTypeSql\} AS list_order_type/g) ?? []).length, 2)
})

test('labor and contract lists reject invalid filters and sort fields with dedicated error codes', () => {
  const source = fs.readFileSync(new URL('./labor-list-routes.ts', import.meta.url), 'utf8')
  assert.match(source, /invalid_labor_column_filters/)
  assert.match(source, /invalid_labor_sort_field/)
  assert.match(source, /invalid_contract_column_filters/)
  assert.match(source, /invalid_contract_sort_field/)
  assert.match(source, /invalid_labor_status/)
  assert.match(source, /invalid_labor_category/)
  assert.match(source, /categories: laborCategorySql/)
  assert.match(source, /invalid_contract_status/)
  assert.match(source, /labor_list_unavailable/)
  assert.match(source, /contract_list_unavailable/)
  assert.match(source, /loadSelectColumnFilterFields/)
  assert.match(source, /parseListPage/)
})

test('labor field save and actions notify after COMMIT, not inside applyLaborAction', () => {
  const source = ['new-quote-workspaces.ts', 'labor-field-save.ts', 'labor-workspace-action-routes.ts']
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
