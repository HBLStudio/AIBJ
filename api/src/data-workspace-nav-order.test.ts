import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { DATA_WORKSPACE_TABLE_NAMES } from '../../shared/reference-config.js'
import {
  applyDataWorkspaceNavOrder,
  DATA_WORKSPACE_NAV_ORDER_INVALID,
  mergeDataWorkspaceNavOrder,
  parseDataWorkspaceNavOrderBody,
  reorderDataWorkspaceNav,
} from '../../shared/data-workspace-nav-order.js'

test('nav order merge keeps saved names then appends new tables', () => {
  const saved = DATA_WORKSPACE_TABLE_NAMES.filter((name) => name !== '上架款K金素链').reverse()
  const merged = mergeDataWorkspaceNavOrder(saved)
  assert.equal(merged[0], saved[0])
  assert.equal(merged.at(-1), '上架款K金素链')
  assert.deepEqual(new Set(merged), new Set(DATA_WORKSPACE_TABLE_NAMES))
  assert.equal(merged.length, DATA_WORKSPACE_TABLE_NAMES.length)
})

test('nav order merge drops unknown names and duplicates', () => {
  const merged = mergeDataWorkspaceNavOrder(['石头表', '石头表', '不存在的表', '链条表'])
  assert.equal(merged[0], '石头表')
  assert.equal(merged[1], '链条表')
  assert.equal(merged.filter((name) => name === '石头表').length, 1)
  assert.equal(merged.includes('不存在的表'), false)
})

test('empty saved order uses the default table list', () => {
  assert.deepEqual(mergeDataWorkspaceNavOrder(null), [...DATA_WORKSPACE_TABLE_NAMES])
  assert.deepEqual(mergeDataWorkspaceNavOrder([]), [...DATA_WORKSPACE_TABLE_NAMES])
})

test('parse rejects unknown, duplicate, or malformed bodies', () => {
  assert.equal(parseDataWorkspaceNavOrderBody(null).ok, false)
  assert.equal(parseDataWorkspaceNavOrderBody({}).ok, false)
  assert.deepEqual(parseDataWorkspaceNavOrderBody({ categories: ['没有这张表'] }), {
    ok: false,
    error: DATA_WORKSPACE_NAV_ORDER_INVALID,
  })
  assert.deepEqual(parseDataWorkspaceNavOrderBody({ categories: ['石头表', '石头表'] }), {
    ok: false,
    error: DATA_WORKSPACE_NAV_ORDER_INVALID,
  })
})

test('parse accepts a unique subset and fills missing tables', () => {
  const parsed = parseDataWorkspaceNavOrderBody({ categories: ['珍珠费表', '石头表'] })
  assert.equal(parsed.ok, true)
  if (!parsed.ok) return
  assert.equal(parsed.categories[0], '珍珠费表')
  assert.equal(parsed.categories[1], '石头表')
  assert.deepEqual(new Set(parsed.categories), new Set(DATA_WORKSPACE_TABLE_NAMES))
})

test('empty categories reset to the default order', () => {
  const parsed = parseDataWorkspaceNavOrderBody({ categories: [] })
  assert.deepEqual(parsed, { ok: true, categories: [...DATA_WORKSPACE_TABLE_NAMES] })
})

test('reorder inserts a table before or after the target', () => {
  const names = ['石头表', '石头材质形状表', '链条表']
  assert.deepEqual(reorderDataWorkspaceNav(names, '链条表', '石头表', false).slice(0, 3), [
    '链条表',
    '石头表',
    '石头材质形状表',
  ])
  assert.deepEqual(reorderDataWorkspaceNav(names, '石头表', '链条表', true).slice(0, 3), [
    '石头材质形状表',
    '链条表',
    '石头表',
  ])
  assert.deepEqual(reorderDataWorkspaceNav(names, '石头表', '石头表', true), names)
})

test('apply reorders table objects and keeps extras last', () => {
  const tables = [
    { category: '石头表', total: 1 },
    { category: '链条表', total: 2 },
    { category: '自定义表', total: 3 },
  ]
  assert.deepEqual(
    applyDataWorkspaceNavOrder(tables, ['链条表', '石头表']).map((item) => item.category),
    ['链条表', '石头表', '自定义表'],
  )
})

test('nav order routes persist a shared order keyed by union_id', () => {
  const source = fs.readFileSync(new URL('./data-workspace-nav-order.ts', import.meta.url), 'utf8')
  const routes = fs.readFileSync(new URL('./reference-data-routes.ts', import.meta.url), 'utf8')
  const app = fs.readFileSync(new URL('./app.ts', import.meta.url), 'utf8')
  const migration = fs.readFileSync(new URL('../../db/migrations/071_data_workspace_nav_order.sql', import.meta.url), 'utf8')
  assert.match(source, /\/api\/data\/nav-order/)
  assert.match(source, /updated_by_union_id/)
  assert.match(source, /data_workspace_nav_order_unavailable/)
  assert.doesNotMatch(source, /open_id/)
  assert.match(routes, /listDataWorkspaceTablesWithNavOrder/)
  assert.match(app, /registerDataWorkspaceNavOrderRoutes/)
  assert.match(migration, /CREATE TABLE IF NOT EXISTS data_workspace_nav_order/)
  assert.doesNotMatch(migration, /CREATE INDEX/)
})
