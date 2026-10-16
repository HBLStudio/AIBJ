import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { QuoteRow } from './quoteTypes'
import { applyQuoteListSseEvent, parseQuoteListSseEvent, type QuoteListViewState } from './quoteListEventPatch'

const row = (overrides: Partial<QuoteRow> = {}): QuoteRow => ({
  feishuRecordId: 'e2e-quote-001',
  localId: 'e2e-local-001',
  item: '戒指 · S925',
  style: '戒指',
  customer: '测试客户',
  material: 'S925',
  amount: '¥1,280.00',
  status: '业务确认',
  image: null,
  submittedAt: '2026-09-01T09:00:00.000Z',
  description: '报价列表交互测试记录',
  ...overrides,
})

const emptySummary = { all: 1, businessConfirmation: 1, quoteReview: 0, approved: 0, returned: 0 }

function view(overrides: Partial<QuoteListViewState> = {}): QuoteListViewState {
  const current = row()
  return {
    rows: [current],
    total: 1,
    summary: emptySummary,
    status: 'all',
    query: '',
    columnFilters: [],
    sortField: '',
    selectedIds: new Set(),
    ...overrides,
  }
}

describe('quote list SSE patch', () => {
  it('parses a list-row event and ignores malformed payloads', () => {
    const parsed = parseQuoteListSseEvent(JSON.stringify({
      recordId: 'e2e-quote-001',
      localId: 'e2e-local-001',
      action: 'updated',
      quote: row({ customer: 'SSE客户', recognitionStatus: '识别中' }),
    }))
    assert.equal(parsed?.quote?.customer, 'SSE客户')
    assert.equal(parseQuoteListSseEvent('{'), null)
    assert.equal(parseQuoteListSseEvent(JSON.stringify({ action: 'updated' })), null)
  })

  it('replaces a visible row without asking for a full reload', () => {
    const result = applyQuoteListSseEvent(view(), {
      recordId: 'e2e-quote-001',
      localId: 'e2e-local-001',
      action: 'updated',
      quote: row({ customer: 'SSE客户', recognitionStatus: '识别中' }),
    })
    assert.equal(result.type, 'apply')
    if (result.type !== 'apply') return
    assert.equal(result.rows[0]?.customer, 'SSE客户')
    assert.equal(result.rows[0]?.recognitionStatus, '识别中')
    assert.equal(result.total, 1)
    assert.equal(result.summary.businessConfirmation, 1)
  })

  it('removes a visible row that no longer matches the selected status card', () => {
    const result = applyQuoteListSseEvent(view({ status: '业务确认', total: 3, summary: { ...emptySummary, all: 8, businessConfirmation: 3, quoteReview: 2 } }), {
      recordId: 'e2e-quote-001',
      action: 'updated',
      quote: row({ status: '报价审核' }),
    })
    assert.equal(result.type, 'apply')
    if (result.type !== 'apply') return
    assert.equal(result.rows.length, 0)
    assert.equal(result.total, 2)
    assert.equal(result.summary.all, 8)
    assert.equal(result.summary.businessConfirmation, 2)
    assert.equal(result.summary.quoteReview, 3)
  })

  it('removes a visible deleted row and ignores off-page deletes', () => {
    const removed = applyQuoteListSseEvent(view({ selectedIds: new Set(['e2e-quote-001']) }), {
      recordId: 'e2e-quote-001',
      localId: 'e2e-local-001',
      action: 'deleted',
    })
    assert.equal(removed.type, 'apply')
    if (removed.type === 'apply') {
      assert.equal(removed.rows.length, 0)
      assert.equal(removed.total, 0)
      assert.equal(removed.summary.all, 0)
      assert.equal(removed.selectedIds.size, 0)
    }
    const ignored = applyQuoteListSseEvent(view(), {
      recordId: 'other-quote',
      localId: 'other-local',
      action: 'deleted',
    })
    assert.equal(ignored.type, 'ignore')
  })

  it('reloads for created events, column filters, search, sort, and missing quote DTOs', () => {
    assert.equal(applyQuoteListSseEvent(view(), { recordId: 'e2e-quote-001', action: 'created', quote: row() }).type, 'reload')
    assert.equal(applyQuoteListSseEvent(view({ columnFilters: [{ field: 'material', values: ['S925'] }] }), { recordId: 'e2e-quote-001', action: 'updated', quote: row() }).type, 'reload')
    assert.equal(applyQuoteListSseEvent(view({ query: '戒指' }), { recordId: 'e2e-quote-001', action: 'updated', quote: row() }).type, 'reload')
    assert.equal(applyQuoteListSseEvent(view({ sortField: 'amount' }), { recordId: 'e2e-quote-001', action: 'updated', quote: row() }).type, 'reload')
    assert.equal(applyQuoteListSseEvent(view(), { recordId: 'e2e-quote-001', action: 'updated' }).type, 'reload')
  })

  it('ignores updates that are not on the current page', () => {
    const result = applyQuoteListSseEvent(view(), {
      recordId: 'off-page',
      localId: 'off-page-local',
      action: 'updated',
      quote: row({ feishuRecordId: 'off-page', localId: 'off-page-local', customer: '其他客户' }),
    })
    assert.equal(result.type, 'ignore')
  })
})
