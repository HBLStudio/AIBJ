import assert from 'node:assert/strict'
import test from 'node:test'
import { buildRecordsUrl } from './dataWorkspaceListModel'
import { emptyDataWorkspaceViewState } from './dataWorkspaceViewStore'

test('builds data workspace requests with OR filters and ordered multi-sort rules', () => {
  const state = {
    ...emptyDataWorkspaceViewState(),
    columnFilters: [
      { field: '材质', values: ['S925'] },
      { field: '款式', values: ['戒指'] },
    ],
    filterLogic: 'or' as const,
    sorts: [
      { field: '创建时间', direction: 'desc' as const },
      { field: 'SKU', direction: 'asc' as const },
    ],
  }

  const url = buildRecordsUrl('供应商花名册', 2, state)
  const params = new URL(url, 'http://localhost').searchParams

  assert.equal(params.get('columnFilterLogic'), 'or')
  assert.deepEqual(JSON.parse(params.get('sortRules') ?? 'null'), state.sorts)
  assert.equal(params.get('sortField'), '创建时间')
  assert.equal(params.get('sortDirection'), 'desc')
})
