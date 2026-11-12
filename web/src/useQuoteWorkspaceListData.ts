import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { applyQuoteListSseEvent, parseQuoteListSseEvent } from './quoteListEventPatch'
import { connectQuoteEventStream } from './quoteEvents'
import type { QuoteRow } from './quoteTypes'
import type { QuoteListColumnFilter, QuoteListColumnFilterField, QuoteListColumnFilterMeta } from './QuoteListColumnFilter'

export type QuoteWorkspaceSummary = {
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

const emptyQuoteWorkspaceSummary: QuoteWorkspaceSummary = {
  all: 0,
  recognizing: 0,
  sent: 0,
  legacyImport: 0,
  productionOrdered: 0,
  design: 0,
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
  setSelectedQuoteIds,
}: {
  page: number
  pageSize: number
  query: string
  status: string
  columnFilters: QuoteListColumnFilter[]
  sortField: QuoteListColumnFilterField | ''
  sortDirection: 'asc' | 'desc'
  setSelectedQuoteIds: Dispatch<SetStateAction<Set<string>>>
}) {
  const [quoteRows, setQuoteRows] = useState<QuoteRow[]>([])
  const [quoteTotal, setQuoteTotal] = useState(0)
  const [quoteSummary, setQuoteSummary] = useState<QuoteWorkspaceSummary>(emptyQuoteWorkspaceSummary)
  const [columnFilterFields, setColumnFilterFields] = useState<QuoteListColumnFilterMeta[]>([])
  const [quoteListError, setQuoteListError] = useState<string | null>(null)
  const [quoteListLoading, setQuoteListLoading] = useState(true)
  const [eventStreamStatus, setEventStreamStatus] = useState<'connected' | 'reconnecting' | null>(null)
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

  const listUrl = useMemo(() => {
    const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize), query, status })
    if (columnFilters.length) params.set('columnFilters', JSON.stringify(columnFilters))
    if (sortField) params.set('sortField', sortField)
    if (sortField) params.set('sortDirection', sortDirection)
    return `/api/quotes?${params.toString()}`
  }, [page, pageSize, query, status, columnFilters, sortField, sortDirection])

  const listViewRef = useRef({ rows: quoteRows, summary: quoteSummary, status, query, columnFilters, sortField })
  listViewRef.current = { rows: quoteRows, summary: quoteSummary, status, query, columnFilters, sortField }

  useEffect(() => {
    if (refreshTimerRef.current !== null) clearTimeout(refreshTimerRef.current)
    refreshTimerRef.current = null
    const controller = new AbortController()
    activeControllerRef.current = controller
    requestPendingRef.current = true
    setQuoteListLoading(true)
    setQuoteListError(null)
    void requestJson<{ quotes: QuoteRow[]; total?: number; summary?: QuoteWorkspaceSummary; columnFilterFields?: QuoteListColumnFilterMeta[] }>(listUrl, { signal: controller.signal }).then((payload) => {
      if (controller.signal.aborted) return
      requestPendingRef.current = false
      setQuoteRows(payload.quotes)
      setQuoteTotal(payload.total ?? payload.quotes.length)
      if (payload.summary) setQuoteSummary({ ...emptyQuoteWorkspaceSummary, ...payload.summary })
      if (payload.columnFilterFields) setColumnFilterFields(payload.columnFilterFields)
      setQuoteListError(null)
      setQuoteListLoading(false)
    }).catch((error) => {
      if (controller.signal.aborted) return
      requestPendingRef.current = false
      setQuoteListError(readableApiError(error, '报价列表加载失败，请重试。'))
      setQuoteListLoading(false)
    })
    return () => { controller.abort() }
  }, [listUrl, reloadKey])

  useEffect(() => {
    const refresh = (event: MessageEvent<string>) => {
      const parsed = parseQuoteListSseEvent(event.data)
      if (!parsed) return
      const result = applyQuoteListSseEvent(listViewRef.current, parsed)
      if (result.type === 'ignore') return
      if (result.type === 'reload' && result.deselectIds && (!requestPendingRef.current || parsed.action === 'deleted')) {
        const deselectIds = result.deselectIds
        setSelectedQuoteIds((current) => {
          if (!deselectIds.some((id) => current.has(id))) return current
          const next = new Set(current)
          for (const id of deselectIds) next.delete(id)
          return next
        })
      }
      if (result.type === 'reload' || requestPendingRef.current) {
        scheduleRefresh()
        return
      }
      listViewRef.current = { ...listViewRef.current, rows: result.rows, summary: result.summary }
      setQuoteRows(result.rows)
      setQuoteSummary(result.summary)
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
  }
}
