import assert from 'node:assert/strict'
import test from 'node:test'
import {
  cloneDataWorkspaceViewState,
  createDataWorkspaceView,
  dataWorkspaceViewStatesEqual,
  DEFAULT_DATA_WORKSPACE_VIEW_NAME,
  emptyDataWorkspaceViewState,
  ensureDataWorkspaceTableViews,
  orderedDataWorkspaceColumns,
  reorderDataWorkspaceColumn,
  uniqueDataWorkspaceViewName,
  visibleDataWorkspaceColumns,
  type DataWorkspaceNamedView,
} from './dataWorkspaceViewStore'

test('visible columns follow saved order and hide selected fields', () => {
  const columns = visibleDataWorkspaceColumns(
    ['石头ID', '图片', '石头形状', '单价(CNY)'],
    { ...emptyDataWorkspaceViewState(), columnOrder: ['图片', '石头ID'], hiddenColumns: ['图片'] },
  )
  assert.deepEqual(columns, ['石头ID', '石头形状', '单价(CNY)'])
})

test('ordered columns keep saved order then append missing fields', () => {
  assert.deepEqual(
    orderedDataWorkspaceColumns(['石头ID', '图片', '石头形状'], ['图片', '石头ID']),
    ['图片', '石头ID', '石头形状'],
  )
})

test('reorder inserts a field before or after the target', () => {
  assert.deepEqual(reorderDataWorkspaceColumn(['图片', '石头ID', '形状'], '形状', '图片', false), ['形状', '图片', '石头ID'])
  assert.deepEqual(reorderDataWorkspaceColumn(['图片', '石头ID', '形状'], '图片', '形状', true), ['石头ID', '形状', '图片'])
  assert.deepEqual(reorderDataWorkspaceColumn(['图片', '石头ID'], '图片', '图片', true), ['图片', '石头ID'])
})

test('unique view names keep 表格 then 表格 2', () => {
  assert.equal(uniqueDataWorkspaceViewName([], DEFAULT_DATA_WORKSPACE_VIEW_NAME), '表格')
  assert.equal(uniqueDataWorkspaceViewName(['表格'], DEFAULT_DATA_WORKSPACE_VIEW_NAME), '表格 2')
  assert.equal(uniqueDataWorkspaceViewName(['表格', '表格 2'], DEFAULT_DATA_WORKSPACE_VIEW_NAME), '表格 3')
  assert.equal(uniqueDataWorkspaceViewName(['表格 2'], DEFAULT_DATA_WORKSPACE_VIEW_NAME), '表格')
  assert.equal(uniqueDataWorkspaceViewName(['筛选 的副本'], '筛选 的副本'), '筛选 的副本 2')
})

test('cloned view state does not share filter arrays', () => {
  const original = emptyDataWorkspaceViewState()
  original.columnFilters.push({ field: '石头形状', values: ['椭圆'] })
  original.filterLogic = 'or'
  original.sorts.push({ field: '单价(CNY)', direction: 'desc' })
  original.hiddenColumns.push('图片')
  original.groupField = '石头材质'
  original.duplicateKeyFields.push('石头材质', '石头规格')
  const cloned = cloneDataWorkspaceViewState(original)
  original.columnFilters[0]!.values.push('圆形')
  original.hiddenColumns.push('单价(CNY)')
  original.groupField = '颜色'
  original.duplicateKeyFields.push('颜色')
  assert.deepEqual(cloned.columnFilters, [{ field: '石头形状', values: ['椭圆'] }])
  assert.deepEqual(cloned.hiddenColumns, ['图片'])
  assert.equal(cloned.groupField, '石头材质')
  assert.deepEqual(cloned.duplicateKeyFields, ['石头材质', '石头规格'])
  assert.equal(cloned.filterLogic, 'or')
  assert.deepEqual(cloned.sorts, [{ field: '单价(CNY)', direction: 'desc' }])
})

test('saved state comparison ignores JSON object key ordering but preserves field ordering', () => {
  const state = { ...emptyDataWorkspaceViewState(), columnFilters: [{ field: '采购员', values: ['甲'], empty: 'not_empty' as const }], columnOrder: ['供应商名称', '采购员'] }
  const reordered = Object.fromEntries(Object.entries(state).reverse()) as typeof state
  reordered.columnFilters = [{ empty: 'not_empty', values: ['甲'], field: '采购员' }]
  assert.equal(dataWorkspaceViewStatesEqual(state, reordered), true)
  assert.equal(dataWorkspaceViewStatesEqual(state, { ...reordered, columnOrder: ['采购员', '供应商名称'] }), false)
})

test('empty stored views become a single 表格 view', () => {
  const ensured = ensureDataWorkspaceTableViews({ views: [], activeViewId: null })
  assert.equal(ensured.views.length, 1)
  assert.equal(ensured.views[0]!.name, '表格')
  assert.equal(ensured.activeViewId, ensured.views[0]!.id)
})

test('missing active view keeps named views and prepends 表格', () => {
  const saved = createDataWorkspaceView('我的筛选')
  const ensured = ensureDataWorkspaceTableViews({ views: [saved], activeViewId: null })
  assert.equal(ensured.views.length, 2)
  assert.equal(ensured.views[0]!.name, '表格')
  assert.equal(ensured.views[1]!.id, saved.id)
  assert.equal(ensured.activeViewId, ensured.views[0]!.id)
})

test('valid active view is kept as-is', () => {
  const saved = createDataWorkspaceView('我的筛选')
  const ensured = ensureDataWorkspaceTableViews({ views: [saved], activeViewId: saved.id })
  assert.equal(ensured.views.length, 1)
  assert.equal(ensured.activeViewId, saved.id)
})

test('named views default to table and keep kanban kind', () => {
  const table = createDataWorkspaceView('表格')
  assert.equal(table.kind, 'table')
  const board = createDataWorkspaceView('看板', emptyDataWorkspaceViewState(), 'kanban')
  assert.equal(board.kind, 'kanban')
  const ensured = ensureDataWorkspaceTableViews({
    views: [{ ...board, kind: 'kanban' }, { ...table, kind: 'unknown' as DataWorkspaceNamedView['kind'] }],
    activeViewId: board.id,
  })
  assert.equal(ensured.views[0]!.kind, 'kanban')
  assert.equal(ensured.views[1]!.kind, 'table')
})
