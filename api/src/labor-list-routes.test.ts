import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'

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
