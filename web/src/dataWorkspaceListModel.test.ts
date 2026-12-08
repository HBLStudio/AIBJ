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

test('ignores saved supplier roster sync filters and retains sync filters for other tables', () => {
  for (const syncStatus of ['pending', 'failed'] as const) {
    const state = { ...emptyDataWorkspaceViewState(), search: '样本', syncStatus }
    const supplier = new URL(buildRecordsUrl('供应商花名册', 1, state), 'http://localhost').searchParams
    const chain = new URL(buildRecordsUrl('链条表', 1, state), 'http://localhost').searchParams
    assert.equal(supplier.get('search'), '样本')
    assert.equal(supplier.has('syncStatus'), false)
    assert.equal(chain.get('syncStatus'), syncStatus)
  }
})

test('data workspace search scope is only sent when a search term exists', () => {
  const idle = { ...emptyDataWorkspaceViewState(), search: '   ', searchScope: 'SKU' }
  const searching = { ...idle, search: 'ABC' }
  assert.equal(new URL(buildRecordsUrl('链条表', 1, idle), 'http://localhost').searchParams.has('searchScope'), false)
  assert.equal(new URL(buildRecordsUrl('链条表', 1, searching), 'http://localhost').searchParams.get('searchScope'), 'SKU')
})
