import assert from 'node:assert/strict'
import test from 'node:test'
import {
  nextQuoteListCursor,
  parseQuoteListCursor,
  quoteListDefaultOrderSql,
  quoteListKeysetSql,
  quoteListPinsUrgent,
  quoteListQuoterDefaultOrderSql,
  quoteListSalesUrgentDefaultOrderSql,
  quoteListSortKeySql,
  quoteListUrgentFirstSql,
  quoteListUsesQuoterDefaultOrder,
  withQuoteListKeyset,
  QUOTE_UPLOAD_BATCH_NULL_UUID,
  QUOTE_UPLOAD_SEQ_NULL_ENCODED,
} from './quote-list-order.js'

const id = '11111111-1111-4111-8111-111111111111'
const batch = '22222222-2222-4222-8222-222222222222'

test('parseQuoteListCursor ignores legacy two-field cursors so OFFSET stays safe', () => {
  assert.equal(parseQuoteListCursor({ afterCreatedAt: '2026-09-17T01:00:00.000Z', afterId: id }), null)
  assert.equal(parseQuoteListCursor({}), null)
})

test('parseQuoteListCursor accepts explicit null batch and seq as empty strings', () => {
  assert.deepEqual(parseQuoteListCursor({
    afterCreatedAt: '2026-09-17T01:00:00.000Z',
    afterId: id,
    afterBatchId: '',
    afterSeq: '',
  }), {
    afterCreatedAt: '2026-09-17T01:00:00.000Z',
    afterBatchId: null,
    afterSeq: null,
    afterId: id,
  })
})

test('parseQuoteListCursor keeps upload queue coordinates', () => {
  assert.deepEqual(parseQuoteListCursor({
    afterCreatedAt: '2026-09-17T01:00:00.000Z',
    afterId: id,
    afterBatchId: batch,
    afterSeq: '3',
  }), {
    afterCreatedAt: '2026-09-17T01:00:00.000Z',
    afterBatchId: batch,
    afterSeq: 3,
    afterId: id,
  })
  assert.equal(parseQuoteListCursor({
    afterCreatedAt: '2026-09-17T01:00:00.000Z',
    afterId: id,
    afterBatchId: 'not-uuid',
    afterSeq: '1',
  }), null)
  assert.equal(parseQuoteListCursor({
    afterCreatedAt: '2026-09-17T01:00:00.000Z',
    afterId: id,
    afterBatchId: batch,
    afterSeq: '0',
  }), null)
})

test('quote list sort key encodes batch DESC NULLS LAST and seq ASC NULLS LAST', () => {
  assert.match(quoteListSortKeySql('q'), new RegExp(QUOTE_UPLOAD_BATCH_NULL_UUID))
  assert.match(quoteListSortKeySql('q'), new RegExp(String(QUOTE_UPLOAD_SEQ_NULL_ENCODED)))
  assert.match(quoteListSortKeySql('q'), /COALESCE\(-q\.upload_seq/)
  assert.match(quoteListDefaultOrderSql, /DESC$/)
})

test('quoter list defaults to latest business review submitted time', () => {
  assert.match(quoteListQuoterDefaultOrderSql, /\(q\.urgent_at IS NULL\) ASC, q\.urgent_at DESC/)
  assert.match(quoteListQuoterDefaultOrderSql, /review_submitted_at DESC NULLS LAST/)
  assert.match(quoteListQuoterDefaultOrderSql, /created_at DESC/)
  assert.equal(quoteListUsesQuoterDefaultOrder({ hasQuoterRole: true }, false), true)
  assert.equal(quoteListUsesQuoterDefaultOrder({ hasQuoterRole: true }, true), false)
  assert.equal(quoteListUsesQuoterDefaultOrder({ hasQuoterRole: false }, false), false)
})

test('sales default pins urgent in all and 报价审核, but not other statuses', () => {
  assert.match(quoteListUrgentFirstSql, /\(q\.urgent_at IS NULL\) ASC, q\.urgent_at DESC/)
  assert.match(quoteListSalesUrgentDefaultOrderSql, /\(q\.urgent_at IS NULL\) ASC, q\.urgent_at DESC/)
  assert.match(quoteListSalesUrgentDefaultOrderSql, /created_at/)
  assert.equal(quoteListPinsUrgent({ hasQuoterRole: false, hasExplicitSort: false, status: 'all' }), true)
  assert.equal(quoteListPinsUrgent({ hasQuoterRole: false, hasExplicitSort: false, status: '报价审核' }), true)
  assert.equal(quoteListPinsUrgent({ hasQuoterRole: false, hasExplicitSort: false, status: '业务确认' }), false)
  assert.equal(quoteListPinsUrgent({ hasQuoterRole: false, hasExplicitSort: true, status: '报价审核' }), false)
  assert.equal(quoteListPinsUrgent({ hasQuoterRole: true, hasExplicitSort: false, status: '业务确认' }), true)
})

test('quote list keyset compares the encoded tuple and copies binds', () => {
  const values = ['union-a']
  const cursor = {
    afterCreatedAt: '2026-09-17T01:00:00.000Z',
    afterBatchId: batch,
    afterSeq: 2,
    afterId: id,
  }
  const { listWhere, listValues } = withQuoteListKeyset({
    whereSql: 'q.deleted_at IS NULL AND q.owner_id = $1',
    values,
    cursor,
  })
  assert.deepEqual(values, ['union-a'])
  assert.deepEqual(listValues, ['union-a', '2026-09-17T01:00:00.000Z', batch, 2, id])
  assert.match(listWhere, /\$2::timestamptz/)
  assert.match(listWhere, /\$3::uuid/)
  assert.match(listWhere, /\$4::int/)
  assert.match(listWhere, /\$5::uuid/)
  assert.match(listWhere, / < \(/)
  const empty = withQuoteListKeyset({ whereSql: 'q.deleted_at IS NULL', values: [], cursor: null })
  assert.equal(empty.listWhere, 'q.deleted_at IS NULL')
  const binds: Array<string | number | null> = []
  quoteListKeysetSql({
    cursor: { afterCreatedAt: '2026-09-17T01:00:00.000Z', afterBatchId: null, afterSeq: null, afterId: id },
    addValue: (value) => {
      binds.push(value)
      return `$${binds.length}`
    },
  })
  assert.deepEqual(binds, ['2026-09-17T01:00:00.000Z', null, null, id])
})

test('nextQuoteListCursor keeps microsecond created_at so same-batch pages are not skipped', () => {
  const id = '11111111-1111-4111-8111-111111111111'
  const batch = '22222222-2222-4222-8222-222222222222'
  assert.deepEqual(nextQuoteListCursor({
    lastCreatedAt: '2026-09-23T07:42:03.627750Z',
    lastBatchId: batch,
    lastSeq: 7,
    lastId: id,
    page: 1,
    pageSize: 10,
    total: 14,
    rowCount: 10,
  }), {
    afterCreatedAt: '2026-09-23T07:42:03.627750Z',
    afterBatchId: batch,
    afterSeq: 7,
    afterId: id,
  })
  assert.deepEqual(parseQuoteListCursor({
    afterCreatedAt: '2026-09-23T07:42:03.627750Z',
    afterId: id,
    afterBatchId: batch,
    afterSeq: '7',
  }), {
    afterCreatedAt: '2026-09-23T07:42:03.627750Z',
    afterBatchId: batch,
    afterSeq: 7,
    afterId: id,
  })
})

test('nextQuoteListCursor only appears when a full page has more rows', () => {
  assert.equal(nextQuoteListCursor({
    lastCreatedAt: '2026-09-17T02:00:00.000Z',
    lastBatchId: batch,
    lastSeq: 4,
    lastId: id,
    page: 1,
    pageSize: 10,
    total: 10,
    rowCount: 10,
  }), null)
  assert.deepEqual(nextQuoteListCursor({
    lastCreatedAt: '2026-09-17T02:00:00.000Z',
    lastBatchId: batch,
    lastSeq: 4,
    lastId: id,
    page: 1,
    pageSize: 10,
    total: 25,
    rowCount: 10,
  }), {
    afterCreatedAt: '2026-09-17T02:00:00.000Z',
    afterBatchId: batch,
    afterSeq: 4,
    afterId: id,
  })
  assert.deepEqual(nextQuoteListCursor({
    lastCreatedAt: '2026-09-17T02:00:00.000Z',
    lastBatchId: null,
    lastSeq: null,
    lastId: id,
    page: 1,
    pageSize: 10,
    total: 25,
    rowCount: 10,
  }), {
    afterCreatedAt: '2026-09-17T02:00:00.000Z',
    afterBatchId: null,
    afterSeq: null,
    afterId: id,
  })
})
