import { parseJsonObject } from '../../shared/json'
import { quoteIsUrgent } from '../../shared/quote-urgent'
import type { QuoteRow } from './quoteTypes'

export type QuoteListSummary = {
  all: number
  recognizing?: number
  sent?: number
  legacyImport?: number
  productionOrdered?: number
  design?: number
  businessConfirmation: number
  quoteReview: number
  approved: number
  returned: number
}

export type QuoteListSseEvent = {
  recordId?: string
  localId?: string
  action?: string
  quote?: QuoteRow
}

export type QuoteListViewState = {
  scope?: string
  rows: QuoteRow[]
  summary: QuoteListSummary
  status: string
  query: string
  columnFilters: unknown[]
  sortField: string
}

export type QuoteListSseApplyResult =
  | { type: 'reload'; deselectIds?: string[] }
  | { type: 'ignore' }
  | { type: 'apply'; rows: QuoteRow[]; summary: QuoteListSummary }

function asQuoteRow(value: unknown): QuoteRow | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const row = value as QuoteRow
  if (typeof row.status !== 'string' || !row.status) return undefined
  if (row.feishuRecordId != null && typeof row.feishuRecordId !== 'string') return undefined
  if (row.localId != null && typeof row.localId !== 'string') return undefined
  if (!row.feishuRecordId && !row.localId) return undefined
  return row
}

export function parseQuoteListSseEvent(data: string): QuoteListSseEvent | null {
  const payload = parseJsonObject(data)
  if (!payload) return null
  const recordId = typeof payload.recordId === 'string' && payload.recordId ? payload.recordId : undefined
  const localId = typeof payload.localId === 'string' && payload.localId ? payload.localId : undefined
  const action = typeof payload.action === 'string' && payload.action ? payload.action : undefined
  const quote = asQuoteRow(payload.quote)
  if (!recordId && !localId && !quote) return null
  return { recordId, localId, action, quote }
}

function eventIds(event: QuoteListSseEvent) {
  return [...new Set([event.localId, event.recordId, event.quote?.localId, event.quote?.feishuRecordId].filter((id): id is string => Boolean(id)))]
}

function summaryKey(status: string): 'businessConfirmation' | 'quoteReview' | 'approved' | 'returned' | null {
  if (status === '业务确认') return 'businessConfirmation'
  if (status === '报价审核') return 'quoteReview'
  if (status === '审核通过') return 'approved'
  if (status === '退回业务') return 'returned'
  return null
}

function bumpStatusCount(summary: QuoteListSummary, status: string, delta: number): QuoteListSummary {
  const key = summaryKey(status)
  if (!key) return summary
  return { ...summary, [key]: Math.max(0, summary[key] + delta) }
}

const orderStatuses = new Set([
  '未下生产单',
  '未下发供应商', '已下发供应商', '合同已变更', '撤回工费审核', '工费报价处理中',
  '工费待审核', '工费审核通过', '工费退回报价', '工费退回跟单', '已下生产单',
])

function hasOrderCategoryFacts(row: QuoteRow) {
  return typeof row.hasProductionOrder === 'boolean'
    && typeof row.orderStatus === 'string' && orderStatuses.has(row.orderStatus)
}

function quoteCategoryCounts(row: QuoteRow) {
  return {
    recognizing: row.recognitionStatus === '识别中',
    sent: row.orderStatus === '已下发供应商',
    legacyImport: Boolean(row.legacySystemId?.trim()),
    productionOrdered: row.hasProductionOrder === true,
  }
}

function adjustQuoteCategories(summary: QuoteListSummary, row: QuoteRow, delta: number): QuoteListSummary {
  const counts = quoteCategoryCounts(row)
  return {
    ...summary,
    recognizing: Math.max(0, (summary.recognizing ?? 0) + (counts.recognizing ? delta : 0)),
    sent: Math.max(0, (summary.sent ?? 0) + (counts.sent ? delta : 0)),
    legacyImport: Math.max(0, (summary.legacyImport ?? 0) + (counts.legacyImport ? delta : 0)),
    productionOrdered: Math.max(0, (summary.productionOrdered ?? 0) + (counts.productionOrdered ? delta : 0)),
  }
}

export function applyQuoteListSseEvent(state: QuoteListViewState, event: QuoteListSseEvent): QuoteListSseApplyResult {
  const ids = eventIds(event)
  if (!ids.length) return { type: 'ignore' }
  if (event.action === 'deleted') return { type: 'reload', deselectIds: ids }
  const nextRow = event.quote
  const index = state.rows.findIndex((row) => ids.some((id) => row.localId === id || row.feishuRecordId === id))
  const existing = state.rows[index]
  if (state.scope !== undefined) {
    const scopeChanged = nextRow?.recordScope !== undefined
      && nextRow.recordScope !== (state.scope === 'test' ? 'test' : 'regular')
    const personnelChanged = existing && nextRow
      && (existing.salespersonUnionId !== nextRow.salespersonUnionId
        || existing.salesperson !== nextRow.salesperson || existing.quoterUnionId !== nextRow.quoterUnionId)
    const leavesStatusCard = nextRow && (
      (summaryKey(state.status) !== null && nextRow.status !== state.status)
      || (state.status === 'recognizing' && nextRow.recognitionStatus !== undefined && nextRow.recognitionStatus !== '识别中')
      || (state.status === 'sent' && hasOrderCategoryFacts(nextRow) && nextRow.orderStatus !== '已下发供应商')
      || (state.status === 'legacy_import' && nextRow.legacySystemId !== undefined && !nextRow.legacySystemId?.trim())
      || (state.status === 'production_ordered' && typeof nextRow.hasProductionOrder === 'boolean' && !nextRow.hasProductionOrder)
    )
    // Re-query authoritative scope, retaining valid rows and selections for ordinary updates.
    return scopeChanged || personnelChanged || leavesStatusCard
      ? { type: 'reload', deselectIds: ids }
      : { type: 'reload' }
  }
  if (event.action === 'created' || state.columnFilters.length || state.query.trim() || state.sortField) return { type: 'reload' }
  // The live row has no authoritative personnel-role membership. Re-query it.
  if (state.status === 'design') return { type: 'reload' }

  if (!nextRow) return { type: 'reload' }
  // An off-page update may change urgency or membership in the current result.
  if (!existing) return { type: 'reload' }
  if (existing.salespersonUnionId !== nextRow.salespersonUnionId || existing.salesperson !== nextRow.salesperson
    || existing.quoterUnionId !== nextRow.quoterUnionId) return { type: 'reload' }
  // Older or incomplete events cannot establish whether both categories still apply.
  if (!hasOrderCategoryFacts(existing) || !hasOrderCategoryFacts(nextRow)) return { type: 'reload' }

  const matchesStatusCard = !state.status || state.status === 'all'
    || nextRow.status === state.status
    || (state.status === 'recognizing' && quoteCategoryCounts(nextRow).recognizing)
    || (state.status === 'sent' && quoteCategoryCounts(nextRow).sent)
    || (state.status === 'legacy_import' && quoteCategoryCounts(nextRow).legacyImport)
    || (state.status === 'production_ordered' && quoteCategoryCounts(nextRow).productionOrdered)
  if (!matchesStatusCard) {
    return { type: 'reload', deselectIds: eventIds({ ...event, quote: existing }) }
  }
  if (quoteIsUrgent(existing.status, existing.urgentAt) !== quoteIsUrgent(nextRow.status, nextRow.urgentAt)) return { type: 'reload' }
  if ((!state.status || state.status === 'all')
    && (existing.submittedAt !== nextRow.submittedAt
      || existing.reviewSubmittedAt !== nextRow.reviewSubmittedAt
      || (quoteIsUrgent(existing.status, existing.urgentAt) && existing.urgentAt !== nextRow.urgentAt))) return { type: 'reload' }
  if ((state.status === '报价审核' && existing.reviewSubmittedAt !== nextRow.reviewSubmittedAt)
    || (state.status === '审核通过' && existing.approvedAt !== nextRow.approvedAt)) return { type: 'reload' }

  const rows = state.rows.map((row, rowIndex) => rowIndex === index ? nextRow : row)
  let summary = adjustQuoteCategories(adjustQuoteCategories(state.summary, existing, -1), nextRow, 1)
  if (existing.status !== nextRow.status) {
    summary = bumpStatusCount(bumpStatusCount(summary, existing.status, -1), nextRow.status, 1)
  }
  return { type: 'apply', rows, summary }
}
