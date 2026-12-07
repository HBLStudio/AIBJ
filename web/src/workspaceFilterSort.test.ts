import assert from 'node:assert/strict'
import test from 'node:test'
import {
  clearWorkspaceFilterSortDraft,
  createWorkspaceFilterSortDraft,
  applyWorkspaceHeaderFilter,
  applyWorkspaceHeaderSort,
  removeWorkspaceFilterDraft,
  updateWorkspaceFilterDraft,
  workspaceFilterOperatorOptions,
  workspaceFilterPanelGeometry,
  workspaceFilterSortCount,
} from './workspaceFilterSort'

test('creates an isolated draft so canceling does not mutate applied conditions', () => {
  const applied = {
    filters: [{ field: 'SKU', values: ['A-001'] }],
    filterLogic: 'and' as const,
    sorts: [{ field: '创建时间', direction: 'desc' as const }],
  }
  const draft = createWorkspaceFilterSortDraft(applied)
  draft.filters[0]!.values[0] = 'B-002'
  draft.filterLogic = 'or'
  draft.sorts[0]!.direction = 'asc'
  assert.deepEqual(applied, {
    filters: [{ field: 'SKU', values: ['A-001'] }],
    filterLogic: 'and',
    sorts: [{ field: '创建时间', direction: 'desc' }],
  })
})

test('updates one draft field while preserving other filter conditions', () => {
  const draft = createWorkspaceFilterSortDraft({
    filters: [
      { field: 'SKU', values: ['A-001'] },
      { field: '材质', values: ['S925'] },
    ],
    sort: null,
  })
  const next = updateWorkspaceFilterDraft(draft, 'SKU', { values: ['B-002'] })
  assert.deepEqual(next.filters, [
    { field: 'SKU', values: ['B-002'] },
    { field: '材质', values: ['S925'] },
  ])
})

test('removes only the selected condition and counts filters plus sorting', () => {
  const draft = createWorkspaceFilterSortDraft({
    filters: [
      { field: 'SKU', values: ['A-001'] },
      { field: '材质', values: ['S925'] },
    ],
    filterLogic: 'and',
    sorts: [{ field: '创建时间', direction: 'asc' }, { field: 'SKU', direction: 'desc' }],
  })
  const next = removeWorkspaceFilterDraft(draft, 'SKU')
  assert.deepEqual(next.filters, [{ field: '材质', values: ['S925'] }])
  assert.equal(workspaceFilterSortCount(next), 3)
})

test('clears all draft filters and sorting', () => {
  const draft = createWorkspaceFilterSortDraft({
    filters: [{ field: 'SKU', values: ['A-001'] }],
    filterLogic: 'or',
    sorts: [{ field: '创建时间', direction: 'asc' }],
  })
  assert.deepEqual(clearWorkspaceFilterSortDraft(draft), { filters: [], filterLogic: 'and', sorts: [] })
})

test('offers the multidimensional table operator set for each field type', () => {
  assert.deepEqual(workspaceFilterOperatorOptions('select').map((item) => item.value), [
    'equals', 'notEquals', 'contains', 'notContains', 'empty', 'not_empty',
  ])
  assert.deepEqual(workspaceFilterOperatorOptions('number').map((item) => item.value), [
    'equals', 'notEquals', 'greaterThan', 'greaterOrEqual', 'lessThan', 'lessOrEqual', 'between', 'empty', 'not_empty',
  ])
  assert.deepEqual(workspaceFilterOperatorOptions('image').map((item) => item.value), ['empty', 'not_empty'])
})

test('keeps the filter and sort panels compact like a multidimensional table', () => {
  assert.deepEqual(workspaceFilterPanelGeometry('filter'), { width: 480, rowHeight: 32 })
  assert.deepEqual(workspaceFilterPanelGeometry('sort'), { width: 400, rowHeight: 32 })
})

test('keeps header filtering scoped to its field and preserves other sort levels', () => {
  assert.deepEqual(
    applyWorkspaceHeaderFilter([{ field: '材质', values: ['S925'] }, { field: 'SKU', values: ['A'] }], '材质', { values: ['K金'] }),
    [{ field: 'SKU', values: ['A'] }, { field: '材质', values: ['K金'] }],
  )
  assert.deepEqual(applyWorkspaceHeaderFilter([{ field: '材质', values: ['S925'] }], '材质', { values: [] }), [])
  assert.deepEqual(applyWorkspaceHeaderSort([{ field: 'SKU', direction: 'asc' }], '创建时间', 'desc'), [{ field: '创建时间', direction: 'desc' }, { field: 'SKU', direction: 'asc' }])
  assert.deepEqual(applyWorkspaceHeaderSort([{ field: '创建时间', direction: 'desc' }, { field: 'SKU', direction: 'asc' }], '创建时间', 'asc'), [{ field: '创建时间', direction: 'asc' }, { field: 'SKU', direction: 'asc' }])
  assert.deepEqual(applyWorkspaceHeaderSort([{ field: '创建时间', direction: 'desc' }, { field: 'SKU', direction: 'asc' }], '创建时间', null), [{ field: 'SKU', direction: 'asc' }])
  assert.deepEqual(applyWorkspaceHeaderSort([{ field: 'A', direction: 'asc' }, { field: 'B', direction: 'asc' }, { field: 'C', direction: 'asc' }], 'D', 'desc'), [{ field: 'D', direction: 'desc' }, { field: 'A', direction: 'asc' }, { field: 'B', direction: 'asc' }])
})
