import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'

test('data workspace views are per-user named table/kanban stores', () => {
  const source = fs.readFileSync(new URL('./data-workspace-views.ts', import.meta.url), 'utf8')
  const appSource = fs.readFileSync(new URL('./app.ts', import.meta.url), 'utf8')
  const migration = fs.readFileSync(new URL('../../db/migrations/066_data_workspace_views.sql', import.meta.url), 'utf8')
  assert.match(source, /\/api\/data\/tables\/:category\/views/)
  assert.match(source, /\/api\/data\/tables\/:category\/views\/import/)
  assert.match(source, /owner_union_id/)
  assert.match(source, /DATA_WORKSPACE_VIEWS_MAX = 40/)
  assert.match(source, /data_workspace_views_import_not_empty/)
  assert.match(source, /data_workspace_view_required/)
  assert.match(source, /kind IN \('table', 'kanban'\)|z\.enum\(\['table', 'kanban'\]\)/)
  assert.match(source, /duplicateKeyFields/)
  assert.match(source, /z\.literal\('empty'\)/)
  assert.match(source, /z\.literal\('not_empty'\)/)
  assert.doesNotMatch(source, /empty: z\.boolean\(\)/)
  assert.match(appSource, /registerDataWorkspaceViewRoutes/)
  assert.match(migration, /CREATE TABLE IF NOT EXISTS data_workspace_views/)
  assert.doesNotMatch(migration, /CREATE INDEX/)
  assert.doesNotMatch(source, /open_id/)
})
