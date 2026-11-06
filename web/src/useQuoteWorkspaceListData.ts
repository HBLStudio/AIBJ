import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { applyQuoteListSseEvent, parseQuoteListSseEvent } from './quoteListEventPatch'
import { connectQuoteEventStream } from './quoteEvents'
import type { QuoteRow } from './quoteTypes'
import type { QuoteListColumnFilter, QuoteListColumnFilterField, QuoteListColumnFilterMeta } from './QuoteListColumnFilter'
import {
  parseWorkspaceListTimeCursor,
  rememberWorkspaceListPageCursor,
  type WorkspaceListTimeCursor,
} from './workspaceListModel'

export type QuoteWorkspaceSummary = {
  all: number
  recognizing?: number
  sent?: number
  legacyImport?: number
  productionOrdered?: number
  businessConfirmation: number
  quoteReview: number
  approved: number
  returned: number
}

const emptyQuoteWorkspaceSummary: QuoteWorkspaceSummary = {
  all: 0,
  recognizing: 0,
  sent: 0,
  legacyImport: 0,
  productionOrdered: 0,
  businessConfirmation: 0,
  quoteReview: 0,
  approved: 0,
  returned: 0,
}

export function useQuoteWorkspaceListData({
  page,
  pageSize,
  query,
  status,
  columnFilters,
  sortField,
  sortDirection,
  canReviewQuotes,
  selectedQuoteIds,
  setSelectedQuoteIds,
}: {
  page: number
  pageSize: number
  query: string
  status: string
  columnFilters: QuoteListColumnFilter[]
  sortField: QuoteListColumnFilterField | ''
  sortDirection: 'asc' | 'desc'
  canReviewQuotes: boolean
  selectedQuoteIds: Set<string>
  setSelectedQuoteIds: Dispatch<SetStateAction<Set<string>>>
}) {
  const [quoteRows, setQuoteRows] = useState<QuoteRow[]>([])
  const [quoteTotal, setQuoteTotal] = useState(0)
  const [quoteSummary, setQuoteSummary] = useState<QuoteWorkspaceSummary>(emptyQuoteWorkspaceSummary)
  const [columnFilterFields, setColumnFilterFields] = useState<QuoteListColumnFilterMeta[]>([])
  const [quoteListError, setQuoteListError] = useState<string | null>(null)
  const [quoteListLoading, setQuoteListLoading] = useState(true)
  const [eventStreamStatus, setEventStreamStatus] = useState<'connected' | 'reconnecting' | null>(null)
  const [pageCursors, setPageCursors] = useState<Record<number, WorkspaceListTimeCursor>>({})
  const [reloadKey, setReloadKey] = useState(0)
  const activeControllerRef = useRef<AbortController | null>(null)
  const requestPendingRef = useRef(false)
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const scheduleRefresh = useCallback(() => {
    requestPendingRef.current = true
    activeControllerRef.current?.abort()
    if (refreshTimerRef.current !== null) return
    refreshTimerRef.current = setTimeout(() => {
      refreshTimerRef.current = null
      setReloadKey((value) => value + 1)
    }, 80)
  }, [])

  const listCursor = !sortField && !canReviewQuotes && page > 1 ? pageCursors[page] ?? null : null
  const listUrl = useMemo(() => {
    const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize), query, status })
    if (columnFilters.length) params.set('columnFilters', JSON.stringify(columnFilters))
    if (sortField) params.set('sortField', sortField)
    if (sortField) params.set('sortDirection', sortDirection)
    if (listCursor) {
      params.set('afterCreatedAt', listCursor.afterCreatedAt)
      params.set('afterId', listCursor.afterId)
      if ('afterBatchId' in listCursor || 'afterSeq' in listCursor) {
        params.set('afterBatchId', listCursor.afterBatchId ?? '')
        params.set('afterSeq', listCursor.afterSeq == null ? '' : String(listCursor.afterSeq))
      }
    }
    return `/api/quotes?${params.toString()}`
  }, [page, pageSize, listCursor, query, status, columnFilters, sortField, sortDirection])

  const listViewRef = useRef({ rows: quoteRows, total: quoteTotal, summary: quoteSummary, status, query, columnFilters, sortField, selectedIds: selectedQuoteIds })
  listViewRef.current = { rows: quoteRows, total: quoteTotal, summary: quoteSummary, status, query, columnFilters, sortField, selectedIds: selectedQuoteIds }

  useEffect(() => {
    if (refreshTimerRef.current !== null) clearTimeout(refreshTimerRef.current)
    refreshTimerRef.current = null
    const controller = new AbortController()
    activeControllerRef.current = controller
    requestPendingRef.current = true
    setQuoteListLoading(true)
    setQuoteListError(null)
    void requestJson<{ quotes: QuoteRow[]; total?: number; summary?: QuoteWorkspaceSummary; columnFilterFields?: QuoteListColumnFilterMeta[]; nextCursor?: WorkspaceListTimeCursor | null }>(listUrl, { signal: controller.signal }).then((payload) => {
      if (controller.signal.aborted) return
      requestPendingRef.current = false
      setQuoteRows(payload.quotes)
      setQuoteTotal(payload.total ?? payload.quotes.length)
      if (payload.summary) setQuoteSummary({ ...emptyQuoteWorkspaceSummary, ...payload.summary })
      if (payload.columnFilterFields) setColumnFilterFields(payload.columnFilterFields)
      setPageCursors((current) => rememberWorkspaceListPageCursor(current, page, parseWorkspaceListTimeCursor(payload.nextCursor)))
      setQuoteListError(null)
      setQuoteListLoading(false)
    }).catch((error) => {
      if (controller.signal.aborted) return
      requestPendingRef.current = false
      setQuoteListError(readableApiError(error, '报价列表加载失败，请重试。'))
      setQuoteListLoading(false)
    })
    return () => { controller.abort() }
  }, [listUrl, page, reloadKey])

  useEffect(() => {
    const refresh = (event: MessageEvent<string>) => {
      const parsed = parseQuoteListSseEvent(event.data)
      if (!parsed) return
      if (requestPendingRef.current) { scheduleRefresh(); return }
      const result = applyQuoteListSseEvent(listViewRef.current, parsed)
      if (result.type === 'ignore') return
      if (result.type === 'reload') {
        scheduleRefresh()
        return
      }
      listViewRef.current = { ...listViewRef.current, rows: result.rows, total: result.total, summary: result.summary, selectedIds: result.selectedIds }
      setQuoteRows(result.rows)
      setQuoteTotal(result.total)
      setQuoteSummary(result.summary)
      setSelectedQuoteIds(result.selectedIds)
    }
    const closeEvents = connectQuoteEventStream({
      url: '/api/quotes/events',
      onUpdate: refresh,
      onStatus: setEventStreamStatus,
      onReconnect: scheduleRefresh,
    })
    return () => {
      if (refreshTimerRef.current !== null) clearTimeout(refreshTimerRef.current)
      refreshTimerRef.current = null
      closeEvents()
    }
  }, [scheduleRefresh, setSelectedQuoteIds])

  return {
    quoteRows,
    setQuoteRows,
    quoteTotal,
    quoteSummary,
    columnFilterFields,
    quoteListError,
    quoteListLoading,
    eventStreamStatus,
    listUrl,
    reloadQuoteList: useCallback(() => setReloadKey((value) => value + 1), []),
    resetPageCursors: useCallback(() => setPageCursors({}), []),
  }
}
