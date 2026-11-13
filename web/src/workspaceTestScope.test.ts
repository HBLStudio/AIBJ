import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError } from './apiClient'
import { readableApiError } from './errorMessages'
import { workspaceListSearchParams } from './workspaceListModel'
import { workspaceListIdsUrl } from './workspaceListSelection'
import {
  clearWorkspaceListViewStore, emptyWorkspaceListView, parseWorkspaceListViewSearch,
  resolveWorkspaceListView, workspaceListFilterKey, workspaceListViewReturnTo, writeWorkspaceListView,
} from './workspaceListViewState'
import { applyQuoteListSseEvent, type QuoteListViewState } from './quoteListEventPatch'
import type { QuoteRow } from './quoteTypes'

test('test scope survives pagination, all-selection and detail return without replacing workflow filters', () => {
  const state = { ...emptyWorkspaceListView(), scope: 'test' as const, status: '老板审核', category: 'bulk' }
  const params = workspaceListSearchParams(state)
  assert.equal(params.get('scope'), 'test')
  assert.equal(params.get('status'), '老板审核')
  assert.equal(params.get('category'), 'bulk')
  const ids = new URL(workspaceListIdsUrl('/api/labor-fee-confirmations?' + params), 'https://local.invalid')
  assert.equal(ids.searchParams.get('scope'), 'test')
  assert.equal(ids.searchParams.get('category'), 'bulk')
  assert.equal(ids.searchParams.has('page'), false)
  assert.equal(new URL(workspaceListViewReturnTo('/labor-fee', state), 'https://local.invalid').searchParams.get('scope'), 'test')
  assert.equal((parseWorkspaceListViewSearch('?scope=test&status=老板审核', emptyWorkspaceListView()) as typeof state).scope, 'test')
  assert.notEqual(workspaceListFilterKey(state), workspaceListFilterKey({ ...state, scope: '' }))
})

test('only an authorized account restores test scope and its selection from temporary state', () => {
  clearWorkspaceListViewStore()
  const state = { ...emptyWorkspaceListView(), scope: 'test' as const, page: 3, selectedIds: ['test-only'] }
  writeWorkspaceListView('quotation', state)
  const restore = resolveWorkspaceListView as (...args: unknown[]) => typeof state
  assert.equal(restore('quotation', '', emptyWorkspaceListView(), true).scope, 'test')
  const denied = restore('quotation', '?scope=test', emptyWorkspaceListView(), false)
  assert.equal(denied.scope, '')
  assert.equal(denied.page, 1)
  assert.deepEqual(denied.selectedIds, [])
  const formal = restore('quotation', '?scope=formal', emptyWorkspaceListView(), true)
  assert.equal(formal.scope, '')
  assert.deepEqual(formal.selectedIds, [])
  const formalLink = restore('quotation', '?status=审核通过', emptyWorkspaceListView(), true)
  assert.equal(formalLink.scope, '')
  assert.deepEqual(formalLink.selectedIds, [])
  clearWorkspaceListViewStore()
})

test('scope rejection messages explain access and keep the request identifier', () => {
  for (const code of ['test_record_scope_forbidden', 'invalid_test_record_scope']) {
    const message = readableApiError(new ApiError(code, 403, code, 'scope-request-1'), '读取失败')
    assert.match(message, /测试|范围/)
    assert.match(message, /scope-request-1/)
    assert.doesNotMatch(message, /test_record|invalid_test/)
  }
})

test('quote events re-read authoritative scope membership even when only the quoter changes', () => {
  const quote = {
    localId: 'scope-quote', feishuRecordId: null, item: '范围验收', style: '戒指', material: 'S925', customer: '',
    amount: '', status: '业务确认', image: null, submittedAt: '', description: '',
    orderStatus: '未下生产单', hasProductionOrder: false, quoterUnionId: 'original-quoter',
  } satisfies QuoteRow
  for (const scope of ['', 'test']) {
    const state = {
      rows: [quote], summary: { all: 1, businessConfirmation: 1, quoteReview: 0, approved: 0, returned: 0 },
      status: 'all', query: '', columnFilters: [], sortField: '', scope,
    } as QuoteListViewState
    assert.deepEqual(applyQuoteListSseEvent(state, { quote: { ...quote, quoterUnionId: 'changed-quoter' } }), {
      type: 'reload', deselectIds: ['scope-quote'],
    })
  }
})
