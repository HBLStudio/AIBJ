import { parseJsonObject } from '../../shared/json'
import type { QuoteRow } from './quoteTypes'

export type QuoteListSummary = {
  all: number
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
  rows: QuoteRow[]
  total: number
  summary: QuoteListSummary
  status: string
  query: string
  columnFilters: unknown[]
  sortField: string
  selectedIds: Set<string>
}

export type QuoteListSseApplyResult =
  | { type: 'reload' }
  | { type: 'ignore' }
  | { type: 'apply'; rows: QuoteRow[]; total: number; summary: QuoteListSummary; selectedIds: Set<string> }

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
  return [event.localId, event.recordId, event.quote?.localId, event.quote?.feishuRecordId].filter((id): id is string => Boolean(id))
}

function rowMatchesEvent(row: QuoteRow, event: QuoteListSseEvent) {
  const ids = eventIds(event)
  return ids.some((id) => row.localId === id || row.feishuRecordId === id)
}

function summaryKey(status: string): keyof Omit<QuoteListSummary, 'all'> | null {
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

function deselectRow(selectedIds: Set<string>, row: QuoteRow) {
  const next = new Set(selectedIds)
  if (row.feishuRecordId) next.delete(row.feishuRecordId)
  if (row.localId) next.delete(row.localId)
  return next
}

function removeVisibleRow(state: QuoteListViewState, index: number, existing: QuoteRow, nextStatus?: string): QuoteListSseApplyResult {
  const rows = state.rows.filter((_, rowIndex) => rowIndex !== index)
  let summary = state.summary
  if (nextStatus && nextStatus !== existing.status) {
    summary = bumpStatusCount(bumpStatusCount(summary, existing.status, -1), nextStatus, 1)
  } else {
    summary = {
      ...bumpStatusCount(summary, existing.status, -1),
      all: Math.max(0, summary.all - 1),
    }
  }
  return {
    type: 'apply',
    rows,
    total: Math.max(0, state.total - 1),
    summary,
    selectedIds: deselectRow(state.selectedIds, existing),
  }
}

export function applyQuoteListSseEvent(state: QuoteListViewState, event: QuoteListSseEvent): QuoteListSseApplyResult {
  if (!eventIds(event).length) return { type: 'ignore' }
  if (state.columnFilters.length || state.query.trim() || state.sortField) return { type: 'reload' }

  const action = event.action ?? 'updated'
  if (action === 'created') return { type: 'reload' }

  const index = state.rows.findIndex((row) => rowMatchesEvent(row, event))
  const existing = index >= 0 ? state.rows[index] : undefined

  if (action === 'deleted') {
    if (!existing || index < 0) return { type: 'ignore' }
    return removeVisibleRow(state, index, existing)
  }

  const nextRow = event.quote
  if (!nextRow) return { type: 'reload' }
  if (!existing || index < 0) return { type: 'ignore' }

  const matchesStatusCard = !state.status || state.status === 'all' || nextRow.status === state.status
  if (!matchesStatusCard) return removeVisibleRow(state, index, existing, nextRow.status)

  const rows = state.rows.map((row, rowIndex) => rowIndex === index ? nextRow : row)
  let summary = state.summary
  if (existing.status !== nextRow.status) {
    summary = bumpStatusCount(bumpStatusCount(summary, existing.status, -1), nextRow.status, 1)
  }
  return { type: 'apply', rows, total: state.total, summary, selectedIds: state.selectedIds }
}
