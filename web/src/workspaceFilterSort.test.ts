import assert from 'node:assert/strict'
import test from 'node:test'
import {
  clearWorkspaceFilterSortDraft,
  createWorkspaceFilterSortDraft,
  removeWorkspaceFilterDraft,
  updateWorkspaceFilterDraft,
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
