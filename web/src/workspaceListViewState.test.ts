import assert from 'node:assert/strict'
import test from 'node:test'
import {
  clearWorkspaceListViewStore,
  emptyWorkspaceListView,
  handleWorkspaceRowClick,
  handleWorkspaceRowDoubleClick,
  focusAdjacentWorkspaceRow,
  handleWorkspaceRowKeyDown,
  handleWorkspaceSelectCellClick,
  isFocusableWorkspaceDataRow,
  isWorkspaceRowInteractiveTarget,
  parseWorkspaceColumnFilters,
  shouldToggleWorkspaceRowOnActivate,
  parseWorkspaceListViewSearch,
  parseWorkspaceListViewState,
  parseWorkspaceSelectedIds,
  readWorkspaceListView,
  resolveWorkspaceListView,
  workspaceListFillClasses,
  workspaceListFilterKey,
  workspaceListViewReturnTo,
  writeWorkspaceListView,
} from './workspaceListViewState'

const sample = {
  page: 3,
  pageSize: 50,
  query: 'S925',
  status: '报价审核',
  category: '',
  filters: [{ field: 'materialStyle', values: ['S925'], secondaryValues: ['戒指'] }],
  filterLogic: 'and' as const,
  sorts: [{ field: 'submittedAt', direction: 'desc' as const }],
  sort: { field: 'submittedAt', direction: 'desc' as const },
  scrollLeft: 180,
  scrollTop: 64,
  selectedIds: ['rec-1', 'rec-2'],
}

test('emptyWorkspaceListView uses workspace-specific status defaults', () => {
  assert.equal(emptyWorkspaceListView({ status: 'all' }).status, 'all')
  assert.equal(emptyWorkspaceListView().page, 1)
  assert.equal(emptyWorkspaceListView({ pageSize: 15 }).pageSize, 10)
  assert.deepEqual(emptyWorkspaceListView().selectedIds, [])
})

test('parseWorkspaceColumnFilters drops invalid items and keeps operators', () => {
  assert.deepEqual(parseWorkspaceColumnFilters([
    { field: 'image', values: [], empty: 'not_empty' },
    { field: '', values: ['x'] },
    { values: ['x'] },
    { field: 'purchaseCost', values: ['100'], operator: 'greaterThan' },
  ]), [
    { field: 'image', values: [], empty: 'not_empty' },
    { field: 'purchaseCost', values: ['100'], operator: 'greaterThan' },
  ])
})

test('parseWorkspaceListViewState clamps page and pageSize', () => {
  const fallback = emptyWorkspaceListView({ status: 'all' })
  const parsed = parseWorkspaceListViewState({
    page: 0,
    pageSize: 15,
    query: 'ring',
    status: '业务确认',
    filters: [{ field: 'customer', values: ['SI'] }],
    sort: { field: 'amount', direction: 'desc' },
    scrollLeft: -8,
    scrollTop: 12.6,
  }, fallback)
  assert.equal(parsed.page, 1)
  assert.equal(parsed.pageSize, 10)
  assert.equal(parsed.query, 'ring')
  assert.equal(parsed.status, '业务确认')
  assert.equal(parsed.scrollLeft, 0)
  assert.equal(parsed.scrollTop, 13)
  assert.deepEqual(parsed.sort, { field: 'amount', direction: 'desc' })
  assert.deepEqual(parsed.selectedIds, [])
})

test('all page sizes survive URL, cached state and detail return paths in every paged workspace', () => {
  clearWorkspaceListViewStore()
  const fallback = emptyWorkspaceListView()
  for (const pageSize of [10, 50, 100, 500]) {
    assert.equal(parseWorkspaceListViewState({ ...sample, pageSize }, fallback).pageSize, pageSize)
    assert.equal(parseWorkspaceListViewSearch(`?pageSize=${pageSize}`, fallback).pageSize, pageSize)
    for (const workspace of ['quotation', 'labor', 'contract', 'production'] as const) {
      writeWorkspaceListView(workspace, { ...sample, pageSize })
      assert.equal(resolveWorkspaceListView(workspace, '', fallback).pageSize, pageSize)
      const returnTo = workspaceListViewReturnTo('/quotes', { ...sample, pageSize })
      assert.equal(resolveWorkspaceListView(workspace, new URL(returnTo, 'http://localhost').search, fallback).pageSize, pageSize)
    }
  }
})

test('legacy page sizes normalize in cached lists and URLs while preserving search conditions', () => {
  clearWorkspaceListViewStore()
  const fallback = emptyWorkspaceListView()
  for (const [previousSize, pageSize] of [[20, 10], [200, 100]]) {
    writeWorkspaceListView('quotation', { ...sample, pageSize: previousSize })
    assert.deepEqual(resolveWorkspaceListView('quotation', '', fallback), { ...sample, pageSize })
    assert.deepEqual(resolveWorkspaceListView('quotation', `?pageSize=${previousSize}`, fallback), { ...sample, pageSize })
  }
})

test('parseWorkspaceListViewSearch overlays list params and keeps stored scroll and selection', () => {
  const parsed = parseWorkspaceListViewSearch(
    '?page=2&pageSize=50&status=%E6%8A%A5%E4%BB%B7%E5%AE%A1%E6%A0%B8&columnFilters=%5B%7B%22field%22%3A%22materialStyle%22%2C%22values%22%3A%5B%22S925%22%5D%7D%5D&sortField=submittedAt&sortDirection=desc',
    { ...emptyWorkspaceListView({ status: 'all' }), scrollLeft: 90, scrollTop: 30, selectedIds: ['keep-me'] },
  )
  assert.equal(parsed.page, 2)
  assert.equal(parsed.pageSize, 50)
  assert.equal(parsed.status, '报价审核')
  assert.deepEqual(parsed.filters, [{ field: 'materialStyle', values: ['S925'] }])
  assert.deepEqual(parsed.sort, { field: 'submittedAt', direction: 'desc' })
  assert.equal(parsed.scrollLeft, 90)
  assert.equal(parsed.scrollTop, 30)
  assert.deepEqual(parsed.selectedIds, ['keep-me'])
})

test('parseWorkspaceSelectedIds keeps unique ids and drops invalid values', () => {
  assert.deepEqual(parseWorkspaceSelectedIds([' rec-1 ', '', 'rec-1', 2, 'rec-2', null]), ['rec-1', 'rec-2'])
  assert.deepEqual(parseWorkspaceSelectedIds('rec-1'), [])
})

test('shouldToggleWorkspaceRowOnActivate toggles every row when checkbox-only selection is off', () => {
  assert.equal(shouldToggleWorkspaceRowOnActivate(true), false)
  assert.equal(shouldToggleWorkspaceRowOnActivate(false), true)
})

test('handleWorkspaceRowClick opens on click when checkbox-only is on, toggles once when off, and ignores the second click of a double-click', () => {
  let opened = 0
  let toggled = 0
  const handlers = { onOpen: () => { opened += 1 }, onToggle: () => { toggled += 1 } }
  handleWorkspaceRowClick({ detail: 1 }, handlers, true)
  assert.equal(opened, 1)
  assert.equal(toggled, 0)
  handleWorkspaceRowClick({ detail: 1 }, handlers, false)
  assert.equal(opened, 1)
  assert.equal(toggled, 1)
  handleWorkspaceRowClick({ detail: 2 }, handlers, false)
  assert.equal(opened, 1)
  assert.equal(toggled, 1)
})

test('isWorkspaceRowInteractiveTarget ignores non-elements and actual buttons in the DOM', () => {
  assert.equal(isWorkspaceRowInteractiveTarget(undefined), false)
  assert.equal(isWorkspaceRowInteractiveTarget({}), false)
  if (typeof document === 'undefined') return
  const button = document.createElement('button')
  const cell = document.createElement('td')
  cell.append(button)
  assert.equal(isWorkspaceRowInteractiveTarget(button), true)
  assert.equal(isWorkspaceRowInteractiveTarget(cell), false)
})

test('handleWorkspaceRowDoubleClick opens only when checkbox-only selection is off', () => {
  let opened = 0
  handleWorkspaceRowDoubleClick(true, () => { opened += 1 })
  assert.equal(opened, 0)
  handleWorkspaceRowDoubleClick(false, () => { opened += 1 })
  assert.equal(opened, 1)
})

test('workspaceListFillClasses fills remaining viewport only when page vertical scroll is off', () => {
  const pageScroll = workspaceListFillClasses(true)
  assert.equal(pageScroll.root, undefined)
  assert.equal(pageScroll.stats, 'workspace-stats')
  assert.equal(pageScroll.section.includes('flex-1'), false)
  assert.equal(pageScroll.tableCard.includes('flex-1'), false)

  const tableScroll = workspaceListFillClasses(false)
  assert.equal(tableScroll.root, 'flex h-full min-h-0 flex-1 flex-col overflow-hidden')
  assert.equal(tableScroll.stats, 'workspace-stats shrink-0')
  assert.equal(tableScroll.section.includes('flex-1'), true)
  assert.equal(tableScroll.tableCard.includes('flex-1'), true)
})

test('handleWorkspaceRowKeyDown opens on Enter and activates on Space', () => {
  let opened = 0
  let activated = 0
  const handlers = { onOpen: () => { opened += 1 }, onActivate: () => { activated += 1 } }
  const row = {}
  handleWorkspaceRowKeyDown({ key: 'Enter', target: row, currentTarget: row, preventDefault() {} }, handlers)
  assert.equal(opened, 1)
  assert.equal(activated, 0)
  handleWorkspaceRowKeyDown({ key: ' ', target: row, currentTarget: row, preventDefault() {} }, handlers)
  assert.equal(opened, 1)
  assert.equal(activated, 1)
  handleWorkspaceRowKeyDown({ key: 'Enter', target: {}, currentTarget: row, preventDefault() {} }, handlers)
  assert.equal(opened, 1)
  assert.equal(activated, 1)
})

test('handleWorkspaceRowKeyDown moves to an adjacent row with arrows and ignores nested targets', () => {
  const moved: number[] = []
  const handlers = { onOpen() {}, onActivate() {}, onMove: (direction: -1 | 1) => { moved.push(direction) } }
  const row = {}
  handleWorkspaceRowKeyDown({ key: 'ArrowDown', target: row, currentTarget: row, preventDefault() {} }, handlers)
  handleWorkspaceRowKeyDown({ key: 'ArrowUp', target: row, currentTarget: row, preventDefault() {} }, handlers)
  handleWorkspaceRowKeyDown({ key: 'ArrowDown', target: {}, currentTarget: row, preventDefault() {} }, handlers)
  assert.deepEqual(moved, [1, -1])
})

test('focusAdjacentWorkspaceRow skips pad rows and does not wrap', () => {
  if (typeof document === 'undefined') return
  const table = document.createElement('table')
  const tbody = document.createElement('tbody')
  const pad = document.createElement('tr')
  pad.setAttribute('aria-hidden', 'true')
  const first = document.createElement('tr')
  first.tabIndex = 0
  const second = document.createElement('tr')
  second.tabIndex = 0
  tbody.append(pad, first, second)
  table.append(tbody)
  document.body.append(table)
  first.focus()
  focusAdjacentWorkspaceRow(first, -1)
  assert.equal(document.activeElement, first)
  focusAdjacentWorkspaceRow(first, 1)
  assert.equal(document.activeElement, second)
  focusAdjacentWorkspaceRow(second, 1)
  assert.equal(document.activeElement, second)
  assert.equal(isFocusableWorkspaceDataRow(pad), false)
  assert.equal(isFocusableWorkspaceDataRow(first), true)
  table.remove()
})

test('handleWorkspaceSelectCellClick toggles the cell and ignores nested checkbox clicks in the browser', () => {
  let stopped = 0
  let toggled = 0
  const toggle = () => { toggled += 1 }
  handleWorkspaceSelectCellClick({ stopPropagation() { stopped += 1 }, target: {} }, toggle)
  assert.equal(stopped, 1)
  assert.equal(toggled, 1)
  const checkbox = typeof HTMLInputElement === 'undefined' ? null : Object.create(HTMLInputElement.prototype)
  if (checkbox) {
    handleWorkspaceSelectCellClick({ stopPropagation() { stopped += 1 }, target: checkbox }, toggle)
    assert.equal(stopped, 2)
    assert.equal(toggled, 1)
  }
})

test('resolveWorkspaceListView prefers stored state when the URL has no list params', () => {
  clearWorkspaceListViewStore()
  writeWorkspaceListView('quotation', sample)
  assert.deepEqual(resolveWorkspaceListView('quotation', '', emptyWorkspaceListView({ status: 'all' })), sample)
  assert.equal(resolveWorkspaceListView('quotation', '?foo=1', emptyWorkspaceListView({ status: 'all' })).page, 3)
  assert.equal(resolveWorkspaceListView('quotation', '?page=4', emptyWorkspaceListView({ status: 'all' })).page, 4)
})

test('workspaceListViewReturnTo encodes page, status, filters and sort', () => {
  const path = workspaceListViewReturnTo('/quotes', sample)
  const params = new URL(path, 'http://localhost').searchParams
  assert.equal(path.startsWith('/quotes?'), true)
  assert.equal(params.get('page'), '3')
  assert.equal(params.get('pageSize'), '50')
  assert.equal(params.get('query'), 'S925')
  assert.equal(params.get('status'), '报价审核')
  assert.equal(params.get('sortField'), 'submittedAt')
  assert.equal(params.get('columnFilters'), JSON.stringify(sample.filters))
})

test('production list view snapshots preserve the active category and workflow view', () => {
  clearWorkspaceListViewStore()
  const productionView = { ...sample, status: 'cad', category: 'sample_order' }
  writeWorkspaceListView('production', productionView)
  assert.deepEqual(readWorkspaceListView('production', emptyWorkspaceListView({ status: 'all' })), { ...productionView, query: '', filters: [], filterLogic: 'and', sorts: [], sort: null, page: 1, selectedIds: [], scrollTop: 0 })

  const returnTo = workspaceListViewReturnTo('/production-orders', productionView)
  const params = new URL(returnTo, 'http://localhost').searchParams
  assert.equal(params.get('status'), 'cad')
  assert.equal(params.get('category'), 'sample_order')
  const explicit = resolveWorkspaceListView('production', new URL(returnTo, 'http://localhost').search, emptyWorkspaceListView({ status: 'all' }))
  assert.equal(explicit.query, productionView.query)
  assert.deepEqual(explicit.filters, productionView.filters)
})

test('workspaceListFilterKey ignores page and scroll so remount does not reset pagination', () => {
  const sameFiltersDifferentPage = { ...sample, page: 1, scrollLeft: 0, scrollTop: 0 }
  const differentStatus = { ...sample, status: 'all' }
  assert.equal(workspaceListFilterKey(sample), workspaceListFilterKey(sameFiltersDifferentPage))
  assert.notEqual(workspaceListFilterKey(sample), workspaceListFilterKey(differentStatus))
})

test('workspaceListFilterKey ignores search scope until a search term exists', () => {
  const idleRequirements = { ...sample, query: '', searchScope: 'requirements' }
  const idleSupplier = { ...sample, query: '   ', searchScope: 'supplier' }
  assert.equal(workspaceListFilterKey(idleRequirements), workspaceListFilterKey(idleSupplier))
  const searchingRequirements = { ...sample, searchScope: 'requirements' }
  const searchingSupplier = { ...sample, searchScope: 'supplier' }
  assert.notEqual(workspaceListFilterKey(searchingRequirements), workspaceListFilterKey(searchingSupplier))
})

test('read and write round-trip through the in-memory store', () => {
  clearWorkspaceListViewStore()
  writeWorkspaceListView('labor', sample)
  assert.deepEqual(readWorkspaceListView('labor', emptyWorkspaceListView()), sample)
  assert.deepEqual(readWorkspaceListView('contract', emptyWorkspaceListView()), emptyWorkspaceListView())
})
