import assert from 'node:assert/strict'
import test from 'node:test'
import { activeWorkspaceSearchScope, applyWorkspaceColumnFilter, columnFilterMenuPosition, mergeWorkspaceFilterMeta, parseWorkspaceListPageInput, parseWorkspaceListTimeCursor, rememberWorkspaceListPageCursor, workspaceColumnFilterMeta, workspaceColumnHeaderMinWidth, workspaceListSearchParams, workspaceSearchCommitDelayMs, WORKSPACE_COLUMN_HEADER_CHROME, WORKSPACE_LIST_DATETIME_COLUMN_MIN_WIDTH, WORKSPACE_PAGE_SIZES, WORKSPACE_SEARCH_DEBOUNCE_MS, type WorkspaceField } from './workspaceListModel'

test('keeps the column filter menu under the trigger when there is room', () => {
  assert.deepEqual(
    columnFilterMenuPosition({ left: 420, bottom: 388 }, { width: 1440 }),
    { left: 420, top: 392 },
  )
})

test('keeps an overflowing menu next to the column instead of the page header', () => {
  assert.deepEqual(
    columnFilterMenuPosition({ left: 900, bottom: 415 }, { width: 1280 }),
    { left: 900, top: 419 },
  )
})

test('keeps the trigger position without viewport measurements', () => {
  assert.deepEqual(
    columnFilterMenuPosition({ left: 200, bottom: 788 }, { width: 1440 }),
    { left: 200, top: 792 },
  )
})

test('header filters use the space above a low header or the available short window', () => {
  const viewport = { width: 900, height: 560 }
  assert.deepEqual(columnFilterMenuPosition({ left: 50, top: 90, bottom: 130 }, viewport), { left: 50, top: 134, maxHeight: 418 })
  assert.deepEqual(columnFilterMenuPosition({ left: 820, top: 450, bottom: 490 }, viewport), {
    left: 608, top: 446, maxHeight: 438, transform: 'translateY(-100%)',
  })
  assert.deepEqual(columnFilterMenuPosition({ left: 100, top: 300, bottom: 340 }, { ...viewport, height: 480 }), {
    left: 100, top: 8, maxHeight: 464,
  })
})

test('caps menu height to the remaining viewport instead of flipping above the trigger', () => {
  assert.deepEqual(
    columnFilterMenuPosition({ left: 900, bottom: 500 }, { width: 1280, height: 720 }),
    { left: 900, top: 504, maxHeight: 208 },
  )
})

test('does not force a 200px floor that would overflow the viewport', () => {
  assert.deepEqual(
    columnFilterMenuPosition({ left: 200, bottom: 700 }, { width: 1440, height: 720 }),
    { left: 200, top: 704, maxHeight: 8 },
  )
})

test('maps status, option and person columns to select filters', () => {
  const fields: WorkspaceField[] = [
    { id: 'laborType', label: '工费类型', type: 'text', options: ['原始工费', '更新工费'] },
    { id: 'laborStatus', label: '工费状态', type: 'status', options: ['报价处理'] },
    { id: 'quoter', label: '报价员', type: 'person' },
    { id: 'productSupplier', label: '产品 / 供应商', type: 'text' },
  ]
  const meta = workspaceColumnFilterMeta(fields, (field) => field === 'quoter' ? ['黄彬琳', ''] : [])
  assert.equal(meta.get('laborType')?.type, 'select')
  assert.equal(meta.get('laborStatus')?.type, 'select')
  assert.deepEqual(meta.get('quoter'), { field: 'quoter', type: 'select', options: [] })
  assert.equal(meta.get('productSupplier')?.type, 'text')
})

test('maps numeric workspace columns to numeric filters', () => {
  const meta = workspaceColumnFilterMeta([{ id: 'finalAmount', label: '最终价格', type: 'number' }], () => [])
  assert.equal(meta.get('finalAmount')?.type, 'number')
})

test('maps image workspace columns to empty-only filters', () => {
  const meta = workspaceColumnFilterMeta([{ id: 'image', label: '产品图', type: 'image' }], () => [])
  assert.equal(meta.get('image')?.type, 'image')
})

test('maps materialStyle workspace columns to dual-select filters', () => {
  const meta = workspaceColumnFilterMeta([{ id: 'materialStyle', label: '材质·款式', type: 'text' }], () => [])
  assert.equal(meta.get('materialStyle')?.type, 'materialStyle')
})

test('applyWorkspaceColumnFilter keeps secondaryValues for materialStyle', () => {
  const withBoth = applyWorkspaceColumnFilter([], 'materialStyle', { values: ['S925'], secondaryValues: ['戒指'] })
  assert.deepEqual(withBoth, [{ field: 'materialStyle', values: ['S925'], secondaryValues: ['戒指'] }])
  assert.deepEqual(applyWorkspaceColumnFilter(withBoth, 'materialStyle', { values: [], secondaryValues: [] }), [])
})

test('mergeWorkspaceFilterMeta keeps static options when the server returns none', () => {
  const fields: WorkspaceField[] = [
    { id: 'laborType', label: '工费类型', type: 'text', options: ['原始工费', '更新工费'] },
    { id: 'quoter', label: '报价员', type: 'person' },
  ]
  const merged = mergeWorkspaceFilterMeta(
    fields,
    [
      { field: 'laborType', type: 'select', options: [] },
      { field: 'quoter', type: 'select', options: ['黄彬琳'] },
    ],
    (field) => field === 'quoter' ? ['本地报价员'] : [],
  )
  assert.deepEqual(merged.get('laborType')?.options, ['原始工费', '更新工费'])
  assert.deepEqual(merged.get('quoter'), { field: 'quoter', type: 'select', options: ['黄彬琳'] })
})

test('empty personnel master data never falls back to people on the current page', () => {
  const fields: WorkspaceField[] = [{ id: 'quoter', label: '报价员', type: 'person' }]
  for (const serverFields of [undefined, [{ field: 'quoter', type: 'select', options: [] }]]) {
    const meta = mergeWorkspaceFilterMeta(fields, serverFields, () => ['停用的历史报价员'])
    assert.deepEqual(meta.get('quoter'), { field: 'quoter', type: 'select', options: [] })
  }
})

test('sizes workspace column headers for icon and label', () => {
  assert.equal(WORKSPACE_COLUMN_HEADER_CHROME, 35)
  assert.equal(WORKSPACE_LIST_DATETIME_COLUMN_MIN_WIDTH, 168)
  assert.equal(workspaceColumnHeaderMinWidth('工费类型'), 35 + 13 * 4)
  assert.ok(workspaceColumnHeaderMinWidth('工费类型') > 80)
})

test('workspace lists share search debounce and page size options', () => {
  assert.equal(WORKSPACE_SEARCH_DEBOUNCE_MS, 280)
  assert.deepEqual(WORKSPACE_PAGE_SIZES, [10, 50, 100, 500])
})

test('cleared workspace search commits immediately so refresh cannot restore the old query', () => {
  assert.equal(workspaceSearchCommitDelayMs('recvv9RHrqPKBK', 'recvv9RHrqPKBK'), null)
  assert.equal(workspaceSearchCommitDelayMs('recvv9RHrqPKBK', ''), WORKSPACE_SEARCH_DEBOUNCE_MS)
  assert.equal(workspaceSearchCommitDelayMs('', 'recvv9RHrqPKBK'), 0)
  assert.equal(workspaceSearchCommitDelayMs('   ', 'recvv9RHrqPKBK'), 0)
  assert.equal(workspaceSearchCommitDelayMs('', ''), null)
})

test('workspaceListSearchParams always sends page and pageSize', () => {
  const params = workspaceListSearchParams({
    page: 2,
    pageSize: 10,
    query: '  SKU-1  ',
    status: '审核通过',
    filters: [{ field: 'laborType', values: ['原始工费'] }],
    sort: { field: 'updatedAt', direction: 'asc' },
  })
  assert.equal(params.get('page'), '2')
  assert.equal(params.get('pageSize'), '10')
  assert.equal(params.get('query'), 'SKU-1')
  assert.equal(params.get('status'), '审核通过')
  assert.equal(params.get('sortField'), 'updatedAt')
  assert.equal(params.get('sortDirection'), 'asc')
  assert.equal(params.get('columnFilters'), JSON.stringify([{ field: 'laborType', values: ['原始工费'] }]))
  assert.equal(params.get('afterCreatedAt'), null)
  assert.equal(params.get('afterId'), null)
})

test('workspace search scope only applies once a search term exists', () => {
  assert.equal(activeWorkspaceSearchScope('', 'requirements'), undefined)
  assert.equal(activeWorkspaceSearchScope('   ', 'requirements'), undefined)
  assert.equal(activeWorkspaceSearchScope('金色项链', 'requirements'), 'requirements')
})

test('workspaceListSearchParams sends a time cursor only when both values are present', () => {
  const params = workspaceListSearchParams({
    page: 2,
    pageSize: 10,
    cursor: { afterCreatedAt: '2026-09-17T01:00:00.000Z', afterId: '11111111-1111-4111-8111-111111111111' },
  })
  assert.equal(params.get('afterCreatedAt'), '2026-09-17T01:00:00.000Z')
  assert.equal(params.get('afterId'), '11111111-1111-4111-8111-111111111111')
  assert.equal(params.get('afterBatchId'), null)
  assert.equal(params.get('afterSeq'), null)
  const withQueue = workspaceListSearchParams({
    page: 2,
    pageSize: 10,
    cursor: {
      afterCreatedAt: '2026-09-17T01:00:00.000Z',
      afterId: '11111111-1111-4111-8111-111111111111',
      afterBatchId: '22222222-2222-4222-8222-222222222222',
      afterSeq: 3,
    },
  })
  assert.equal(withQueue.get('afterBatchId'), '22222222-2222-4222-8222-222222222222')
  assert.equal(withQueue.get('afterSeq'), '3')
  const nullQueue = workspaceListSearchParams({
    page: 2,
    pageSize: 10,
    cursor: {
      afterCreatedAt: '2026-09-17T01:00:00.000Z',
      afterId: '11111111-1111-4111-8111-111111111111',
      afterBatchId: null,
      afterSeq: null,
    },
  })
  assert.equal(nullQueue.get('afterBatchId'), '')
  assert.equal(nullQueue.get('afterSeq'), '')
  const incomplete = workspaceListSearchParams({
    page: 2,
    pageSize: 10,
    cursor: { afterCreatedAt: '2026-09-17T01:00:00.000Z', afterId: '' },
  })
  assert.equal(incomplete.get('afterCreatedAt'), null)
  assert.equal(incomplete.get('afterId'), null)
})

test('parseWorkspaceListTimeCursor rejects incomplete payloads', () => {
  assert.equal(parseWorkspaceListTimeCursor(null), null)
  assert.equal(parseWorkspaceListTimeCursor('2026-09-17T01:00:00.000Z'), null)
  assert.equal(parseWorkspaceListTimeCursor({ afterCreatedAt: '2026-09-17T01:00:00.000Z' }), null)
  assert.equal(parseWorkspaceListTimeCursor({ afterCreatedAt: '  ', afterId: 'id-1' }), null)
  assert.deepEqual(parseWorkspaceListTimeCursor({ afterCreatedAt: '2026-09-17T01:00:00.000Z', afterId: 'id-1' }), {
    afterCreatedAt: '2026-09-17T01:00:00.000Z',
    afterId: 'id-1',
  })
  assert.deepEqual(parseWorkspaceListTimeCursor({
    afterCreatedAt: '2026-09-17T01:00:00.000Z',
    afterId: 'id-1',
    afterBatchId: '22222222-2222-4222-8222-222222222222',
    afterSeq: 3,
  }), {
    afterCreatedAt: '2026-09-17T01:00:00.000Z',
    afterId: 'id-1',
    afterBatchId: '22222222-2222-4222-8222-222222222222',
    afterSeq: 3,
  })
  assert.deepEqual(parseWorkspaceListTimeCursor({
    afterCreatedAt: '2026-09-17T01:00:00.000Z',
    afterId: 'id-1',
    afterBatchId: null,
    afterSeq: null,
  }), {
    afterCreatedAt: '2026-09-17T01:00:00.000Z',
    afterId: 'id-1',
    afterBatchId: null,
    afterSeq: null,
  })
})

test('parseWorkspaceListPageInput accepts digits and clamps to the last page', () => {
  assert.equal(parseWorkspaceListPageInput('3', 10), 3)
  assert.equal(parseWorkspaceListPageInput(' 12 ', 10), 10)
  assert.equal(parseWorkspaceListPageInput('0', 10), null)
  assert.equal(parseWorkspaceListPageInput('', 10), null)
  assert.equal(parseWorkspaceListPageInput('2e1', 10), null)
  assert.equal(parseWorkspaceListPageInput('-2', 10), null)
  assert.equal(parseWorkspaceListPageInput('1.5', 10), null)
})

test('rememberWorkspaceListPageCursor stores the next page and short-circuits unchanged values', () => {
  const cursor = { afterCreatedAt: '2026-09-17T01:00:00.000Z', afterId: 'id-1' }
  const stored = rememberWorkspaceListPageCursor({}, 1, cursor)
  assert.deepEqual(stored, { 2: cursor })
  assert.equal(rememberWorkspaceListPageCursor(stored, 1, cursor), stored)
  assert.deepEqual(rememberWorkspaceListPageCursor(stored, 1, null), {})
  const empty: Record<number, typeof cursor> = {}
  assert.equal(rememberWorkspaceListPageCursor(empty, 1, null), empty)
})
