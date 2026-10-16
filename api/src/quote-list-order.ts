import { normalizeTimestamptzCursor, parseListTimeCursor } from './list-keyset.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
export const QUOTE_UPLOAD_BATCH_NULL_UUID = '00000000-0000-0000-0000-000000000000'
export const QUOTE_UPLOAD_SEQ_NULL_ENCODED = -2147483648

export type QuoteListCursor = {
  afterCreatedAt: string
  afterBatchId: string | null
  afterSeq: number | null
  afterId: string
}

export type QuoteListCursorQuery = {
  afterCreatedAt?: string
  afterId?: string
  afterBatchId?: string
  afterSeq?: string
}

export function quoteListSortKeySql(alias = 'q') {
  return `(${alias}.created_at, COALESCE(${alias}.upload_batch_id, '${QUOTE_UPLOAD_BATCH_NULL_UUID}'::uuid), COALESCE(-${alias}.upload_seq, ${QUOTE_UPLOAD_SEQ_NULL_ENCODED}), ${alias}.id)`
}

export const quoteListUrgentFirstSql = '(q.urgent_at IS NULL) ASC, q.urgent_at DESC'
export const quoteListDefaultOrderSql = `${quoteListSortKeySql('q')} DESC`
export const quoteListSalesUrgentDefaultOrderSql = `${quoteListUrgentFirstSql}, ${quoteListSortKeySql('q')} DESC`
export const quoteListQuoterDefaultOrderSql = `${quoteListUrgentFirstSql}, q.review_submitted_at DESC NULLS LAST, q.created_at DESC, q.id DESC`

export function quoteListUsesQuoterDefaultOrder(scope: { hasQuoterRole: boolean }, hasExplicitSort: boolean) {
  return Boolean(scope.hasQuoterRole) && !hasExplicitSort
}

export function quoteListPinsUrgent(input: { hasQuoterRole: boolean; hasExplicitSort: boolean; status?: string }) {
  if (input.hasExplicitSort) return false
  if (input.hasQuoterRole) return true
  const status = input.status?.trim() || 'all'
  return status === 'all' || status === '报价审核'
}

export function parseQuoteListCursor(query: QuoteListCursorQuery): QuoteListCursor | null {
  const base = parseListTimeCursor(query.afterCreatedAt, query.afterId)
  if (!base) return null
  if (query.afterBatchId === undefined && query.afterSeq === undefined) return null
  let afterBatchId: string | null = null
  if (typeof query.afterBatchId === 'string' && query.afterBatchId.trim()) {
    if (!UUID_RE.test(query.afterBatchId.trim())) return null
    afterBatchId = query.afterBatchId.trim()
  }
  let afterSeq: number | null = null
  if (typeof query.afterSeq === 'string' && query.afterSeq.trim()) {
    const seq = Number(query.afterSeq)
    if (!Number.isInteger(seq) || seq < 1) return null
    afterSeq = seq
  }
  return { afterCreatedAt: base.afterCreatedAt, afterBatchId, afterSeq, afterId: base.afterId }
}

export function quoteListKeysetSql(input: {
  cursor: QuoteListCursor | null
  addValue: (value: string | number | null) => string
}) {
  if (!input.cursor) return ''
  const timeParam = `${input.addValue(input.cursor.afterCreatedAt)}::timestamptz`
  const batchParam = `${input.addValue(input.cursor.afterBatchId)}::uuid`
  const seqParam = `${input.addValue(input.cursor.afterSeq)}::int`
  const idParam = `${input.addValue(input.cursor.afterId)}::uuid`
  return ` AND ${quoteListSortKeySql('q')} < (${timeParam}, COALESCE(${batchParam}, '${QUOTE_UPLOAD_BATCH_NULL_UUID}'::uuid), COALESCE(-${seqParam}, ${QUOTE_UPLOAD_SEQ_NULL_ENCODED}), ${idParam})`
}

export function withQuoteListKeyset<T>(input: {
  whereSql: string
  values: readonly T[]
  cursor: QuoteListCursor | null
}): { listWhere: string; listValues: T[] } {
  const listValues = [...input.values]
  const listWhere = input.cursor
    ? `${input.whereSql}${quoteListKeysetSql({
      cursor: input.cursor,
      addValue: (value) => {
        listValues.push(value as T)
        return `$${listValues.length}`
      },
    })}`
    : input.whereSql
  return { listWhere, listValues }
}

export function nextQuoteListCursor(input: {
  lastCreatedAt: Date | string | null | undefined
  lastBatchId: string | null | undefined
  lastSeq: number | string | null | undefined
  lastId: string | null | undefined
  page: number
  pageSize: number
  total: number
  rowCount: number
}): QuoteListCursor | null {
  const afterCreatedAt = normalizeTimestamptzCursor(input.lastCreatedAt)
  if (!afterCreatedAt || !input.lastId || !UUID_RE.test(input.lastId)) return null
  if (input.rowCount < input.pageSize) return null
  if (input.page * input.pageSize >= input.total) return null
  const batch = typeof input.lastBatchId === 'string' && UUID_RE.test(input.lastBatchId) ? input.lastBatchId : null
  if (input.lastSeq == null || input.lastSeq === '') {
    return { afterCreatedAt, afterBatchId: batch, afterSeq: null, afterId: input.lastId }
  }
  const seq = Number(input.lastSeq)
  if (!Number.isInteger(seq) || seq < 1) return null
  return { afterCreatedAt, afterBatchId: batch, afterSeq: seq, afterId: input.lastId }
}
