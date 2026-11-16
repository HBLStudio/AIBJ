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
  orderStatus: '未下生产单',
  hasProductionOrder: false,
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
    summary: emptySummary,
    status: 'all',
    query: '',
    columnFilters: [],
    sortField: '',
    ...overrides,
  }
}

describe('quote list SSE patch', () => {
  it('preserves valid scoped selections while rechecking ordinary on-page and off-page updates', () => {
    for (const scope of ['', 'test']) {
      const existing = row({ recordScope: scope === 'test' ? 'test' : 'regular' })
      for (const next of [existing, { ...existing, localId: 'off-page-local', feishuRecordId: 'off-page' }]) {
        assert.deepEqual(applyQuoteListSseEvent(view({ scope, rows: [existing] }), {
          action: 'updated', quote: { ...next, customer: '更新客户' },
        }), { type: 'reload' })
      }
    }
  })

  it('invalidates the affected scoped record when its personnel or authoritative scope changes', () => {
    const existing = row({ recordScope: 'regular', salespersonUnionId: 'sales-union', quoterUnionId: 'quoter-union' })
    for (const changes of [{ salespersonUnionId: 'other-sales' }, { quoterUnionId: 'other-quoter' }, { recordScope: 'test' as const }]) {
      assert.deepEqual(applyQuoteListSseEvent(view({ scope: '', rows: [existing] }), {
        action: 'updated', quote: { ...existing, ...changes },
      }), { type: 'reload', deselectIds: ['e2e-local-001', 'e2e-quote-001'] })
    }
  })

  it('deselects scoped records that explicitly leave the current status card, including off-page selections', () => {
    for (const scope of ['', 'test']) {
      for (const offPage of [false, true]) {
        for (const [status, before, after] of [
          ['业务确认', { status: '业务确认' }, { status: '报价审核' }],
          ['recognizing', { recognitionStatus: '识别中' }, { recognitionStatus: '识别成功' }],
          ['sent', { orderStatus: '已下发供应商' }, { orderStatus: '合同已变更' }],
          ['legacy_import', { legacySystemId: '旧系统-1' }, { legacySystemId: '' }],
          ['production_ordered', { hasProductionOrder: true }, { hasProductionOrder: false }],
        ] as const) {
          const existing = row({ ...before, recordScope: scope === 'test' ? 'test' : 'regular' })
          assert.deepEqual(applyQuoteListSseEvent(view({ scope, status, rows: offPage ? [] : [existing] }), {
            quote: { ...existing, ...after },
          }), { type: 'reload', deselectIds: ['e2e-local-001', 'e2e-quote-001'] })
        }
      }
    }
  })

  it('applies unordered progress and counts production membership only after an order exists', () => {
    const existing = row()
    const updated = { ...existing, customer: '更新客户' }
    const result = applyQuoteListSseEvent(view(), { quote: updated })
    assert.equal(result.type, 'apply')
    if (result.type !== 'apply') return
    assert.equal(result.rows[0].orderStatus, '未下生产单')
    assert.equal(result.summary.productionOrdered, 0)
    assert.equal(result.summary.sent, 0)
    const ordered = applyQuoteListSseEvent({ ...view(), rows: result.rows, summary: result.summary }, {
      quote: { ...updated, orderStatus: '已下生产单', hasProductionOrder: true },
    })
    assert.equal(ordered.type, 'apply')
    if (ordered.type === 'apply') assert.equal(ordered.summary.productionOrdered, 1)
  })
  it('reloads design membership from the server on live updates in every workflow status', () => {
    for (const status of ['业务确认', '报价审核', '审核通过', '退回业务']) {
      const existing = row({ status })
      const result = applyQuoteListSseEvent(view({ status: 'design', rows: [existing] }), {
        quote: { ...existing, customer: '新客户' },
      })
      assert.equal(result.type, 'reload')
    }
  })

  it('reloads all when legacy ordering timestamps change and rechecks design membership', () => {
    for (const field of ['submittedAt', 'reviewSubmittedAt', 'urgentAt'] as const) {
      const existing = row({ status: '报价审核', urgentAt: '2026-11-10T03:00:00Z' })
      const event = { quote: { ...existing, [field]: '2026-11-11T02:00:00Z' } }
      for (const status of ['all', '']) {
        assert.equal(applyQuoteListSseEvent(view({ status, rows: [existing] }), event).type, 'reload')
      }
      assert.equal(applyQuoteListSseEvent(view({ status: 'design', rows: [existing] }), event).type, 'reload')
    }
  })

  it('reloads time-sorted status views when their ordering time changes', () => {
    for (const [status, field] of [['报价审核', 'reviewSubmittedAt'], ['审核通过', 'approvedAt']] as const) {
      const existing = row({ status, [field]: '2026-11-11T01:00:00Z' })
      assert.equal(applyQuoteListSseEvent(view({ status, rows: [existing] }), {
        quote: { ...existing, [field]: '2026-11-11T02:00:00Z' },
      }).type, 'reload')
      assert.equal(applyQuoteListSseEvent(view({ status, rows: [existing] }), {
        quote: { ...existing, customer: '改名客户' },
      }).type, 'apply')
    }
  })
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
    assert.equal(result.summary.businessConfirmation, 1)
  })

  it('reloads and backfills the page when a visible row leaves the selected status card', () => {
    const result = applyQuoteListSseEvent(view({ status: '业务确认', summary: { ...emptySummary, all: 8, businessConfirmation: 3, quoteReview: 2 } }), {
      recordId: 'e2e-quote-001',
      action: 'updated',
      quote: row({ status: '报价审核' }),
    })
    assert.deepEqual(result, { type: 'reload', deselectIds: ['e2e-quote-001', 'e2e-local-001'] })
  })

  it('reloads for both visible and off-page deletes so rows and totals stay accurate', () => {
    const removed = applyQuoteListSseEvent(view(), {
      recordId: 'e2e-quote-001',
      localId: 'e2e-local-001',
      action: 'deleted',
    })
    assert.equal(removed.type, 'reload')
    const offPage = applyQuoteListSseEvent(view(), {
      recordId: 'other-quote',
      localId: 'other-local',
      action: 'deleted',
    })
    assert.deepEqual(offPage, { type: 'reload', deselectIds: ['other-local', 'other-quote'] })
  })

  it('reloads for created events, column filters, search, sort, and missing quote DTOs', () => {
    assert.equal(applyQuoteListSseEvent(view(), { recordId: 'e2e-quote-001', action: 'created', quote: row() }).type, 'reload')
    assert.equal(applyQuoteListSseEvent(view({ columnFilters: [{ field: 'material', values: ['S925'] }] }), { recordId: 'e2e-quote-001', action: 'updated', quote: row() }).type, 'reload')
    assert.equal(applyQuoteListSseEvent(view({ query: '戒指' }), { recordId: 'e2e-quote-001', action: 'updated', quote: row() }).type, 'reload')
    assert.equal(applyQuoteListSseEvent(view({ sortField: 'amount' }), { recordId: 'e2e-quote-001', action: 'updated', quote: row() }).type, 'reload')
    assert.equal(applyQuoteListSseEvent(view(), { recordId: 'e2e-quote-001', action: 'updated' }).type, 'reload')
  })

  it('reloads an off-page update because a change in urgency can move the quote into this page', () => {
    const result = applyQuoteListSseEvent(view(), {
      recordId: 'off-page',
      localId: 'off-page-local',
      action: 'updated',
      quote: row({ feishuRecordId: 'off-page', localId: 'off-page-local', status: '报价审核', urgentAt: '2026-11-10T03:00:00.000Z' }),
    })
    assert.equal(result.type, 'reload')
  })

  it('reloads a visible quote only when its urgent group changes', () => {
    const urgent = row({ status: '报价审核', urgentAt: '2026-11-10T03:00:00.000Z' })
    const ordinary = row({ status: '报价审核', urgentAt: null })
    assert.equal(applyQuoteListSseEvent(view({ rows: [ordinary] }), { quote: urgent }).type, 'reload')
    assert.equal(applyQuoteListSseEvent(view({ rows: [urgent] }), { quote: ordinary }).type, 'reload')
    assert.equal(applyQuoteListSseEvent(view({ status: 'design', rows: [urgent] }), {
      quote: { ...urgent, urgentAt: '2026-11-10T03:05:00.000Z' },
    }).type, 'reload')
    const notInReview = row({ status: '业务确认' })
    assert.equal(applyQuoteListSseEvent(view({ rows: [notInReview] }), {
      quote: { ...notInReview, urgentAt: urgent.urgentAt },
    }).type, 'apply')
  })

  it('keeps production membership when the supplier contract is issued', () => {
    const existing = row({ orderStatus: '已下生产单', hasProductionOrder: true })
    const next = { ...existing, orderStatus: '已下发供应商' }
    for (const status of ['all', 'production_ordered']) {
      const result = applyQuoteListSseEvent(view({
        rows: [existing], status, summary: { ...emptySummary, sent: 0, productionOrdered: 1 },
      }), { quote: next })
      assert.equal(result.type, 'apply', status)
      if (result.type !== 'apply') continue
      assert.equal(result.rows[0].orderStatus, '已下发供应商')
      assert.equal(result.summary.sent, 1)
      assert.equal(result.summary.productionOrdered, 1)
      assert.equal(result.summary.all, 1)
    }
  })

  it('updates production membership independently of an unchanged supplier status', () => {
    for (const [before, after, count] of [[false, true, 1], [true, false, 0]] as const) {
      const existing = row({ orderStatus: '已下发供应商', hasProductionOrder: before })
      const result = applyQuoteListSseEvent(view({
        rows: [existing], summary: { ...emptySummary, sent: 1, productionOrdered: before ? 1 : 0 },
      }), { quote: { ...existing, hasProductionOrder: after } })
      assert.equal(result.type, 'apply')
      if (result.type !== 'apply') continue
      assert.equal(result.summary.sent, 1)
      assert.equal(result.summary.productionOrdered, count)
    }
  })

  it('retains production counts through contract changes, withdrawal, and reissue', () => {
    const sent = row({ orderStatus: '已下发供应商', hasProductionOrder: true })
    for (const orderStatus of ['合同已变更', '撤回工费审核']) {
      const changed = { ...sent, orderStatus }
      const result = applyQuoteListSseEvent(view({
        rows: [sent], status: 'production_ordered', summary: { ...emptySummary, sent: 1, productionOrdered: 1 },
      }), { quote: changed })
      assert.equal(result.type, 'apply', orderStatus)
      if (result.type !== 'apply') continue
      assert.equal(result.summary.sent, 0)
      assert.equal(result.summary.productionOrdered, 1)
      assert.equal(result.rows[0].orderStatus, orderStatus)
      const reissued = applyQuoteListSseEvent(view({ rows: result.rows, summary: result.summary }), { quote: sent })
      assert.equal(reissued.type, 'apply')
      if (reissued.type !== 'apply') continue
      assert.equal(reissued.summary.sent, 1)
      assert.equal(reissued.summary.productionOrdered, 1)
    }
  })

  it('reloads and deselects a row that leaves the sent or production category', () => {
    const existing = row({ orderStatus: '已下发供应商', hasProductionOrder: true })
    for (const [status, next] of [
      ['sent', { ...existing, orderStatus: '合同已变更' }],
      ['production_ordered', { ...existing, hasProductionOrder: false }],
    ] as const) {
      assert.deepEqual(applyQuoteListSseEvent(view({ rows: [existing], status }), { quote: next }), {
        type: 'reload', deselectIds: ['e2e-local-001', 'e2e-quote-001'],
      })
    }
  })

  it('reloads incomplete or older rows instead of guessing category membership', () => {
    const complete = row({ orderStatus: '已下发供应商', hasProductionOrder: true })
    for (const incomplete of [
      { ...complete, hasProductionOrder: undefined },
      { ...complete, hasProductionOrder: 'true' as unknown as boolean },
      { ...complete, orderStatus: undefined },
      { ...complete, orderStatus: null },
      { ...complete, orderStatus: '已下发' },
    ]) {
      assert.equal(applyQuoteListSseEvent(view({ rows: [complete] }), { quote: incomplete }).type, 'reload')
      assert.equal(applyQuoteListSseEvent(view({ rows: [incomplete] }), { quote: complete }).type, 'reload')
    }
  })

  it('patches ordinary content without changing overlapping category counts', () => {
    const existing = row({ orderStatus: '已下发供应商', hasProductionOrder: true })
    const result = applyQuoteListSseEvent(view({
      rows: [existing], summary: { ...emptySummary, sent: 1, productionOrdered: 1 },
    }), { quote: { ...existing, customer: '新的客户名称' } })
    assert.equal(result.type, 'apply')
    if (result.type !== 'apply') return
    assert.equal(result.rows[0].customer, '新的客户名称')
    assert.equal(result.summary.sent, 1)
    assert.equal(result.summary.productionOrdered, 1)
  })
})
