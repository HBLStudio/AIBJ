import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { applyQuoteListSseEvent, parseQuoteListSseEvent } from './quoteListEventPatch'
import { connectQuoteEventStream } from './quoteEvents'
import { withWorkspaceRecordScope } from './workspaceRecordScope'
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
  scope = '',
  columnFilters,
  sortField,
  sortDirection,
  setSelectedQuoteIds,
}: {
  page: number
  pageSize: number
  query: string
  status: string
  scope?: string
  columnFilters: QuoteListColumnFilter[]
  sortField: QuoteListColumnFilterField | ''
  sortDirection: 'asc' | 'desc'
  setSelectedQuoteIds: Dispatch<SetStateAction<Set<string>>>
}) {
  const [quoteRows, setQuoteRows] = useState<QuoteRow[]>([])
  const [quoteTotal, setQuoteTotal] = useState(0)
  const [testTotal, setTestTotal] = useState<number | undefined>(undefined)
  const [resultUrl, setResultUrl] = useState<string | null>(null)
  const [quoteSummary, setQuoteSummary] = useState<QuoteWorkspaceSummary>(emptyQuoteWorkspaceSummary)
  const [columnFilterFields, setColumnFilterFields] = useState<QuoteListColumnFilterMeta[]>([])
  const [quoteListError, setQuoteListError] = useState<string | null>(null)
  const [errorUrl, setErrorUrl] = useState<string | null>(null)
  const [quoteListLoading, setQuoteListLoading] = useState(true)
  const [eventStreamStatus, setEventStreamStatus] = useState<'connected' | 'reconnecting' | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [selectionResetKey, setSelectionResetKey] = useState(0)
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
    if (scope === 'test') params.set('scope', 'test')
    if (columnFilters.length) params.set('columnFilters', JSON.stringify(columnFilters))
    if (sortField) params.set('sortField', sortField)
    if (sortField) params.set('sortDirection', sortDirection)
    return `/api/quotes?${params.toString()}`
  }, [page, pageSize, query, status, scope, columnFilters, sortField, sortDirection])

  const listViewRef = useRef({ rows: quoteRows, summary: quoteSummary, status, scope, query, columnFilters, sortField })
  listViewRef.current = { rows: quoteRows, summary: quoteSummary, status, scope, query, columnFilters, sortField }

  useEffect(() => {
    if (refreshTimerRef.current !== null) clearTimeout(refreshTimerRef.current)
    refreshTimerRef.current = null
    const controller = new AbortController()
    activeControllerRef.current = controller
    requestPendingRef.current = true
    setQuoteListLoading(true)
    setQuoteListError(null)
    void requestJson<{ quotes: QuoteRow[]; total?: number; testTotal?: number; summary?: QuoteWorkspaceSummary; columnFilterFields?: QuoteListColumnFilterMeta[] }>(listUrl, { signal: controller.signal }).then((payload) => {
      if (controller.signal.aborted) return
      requestPendingRef.current = false
      setQuoteRows(payload.quotes)
      setResultUrl(listUrl)
      setTestTotal(payload.testTotal)
      setQuoteTotal(payload.total ?? payload.quotes.length)
      setQuoteSummary({ ...emptyQuoteWorkspaceSummary, ...payload.summary })
      setColumnFilterFields(payload.columnFilterFields ?? [])
      setQuoteListError(null)
      setErrorUrl(null)
      setQuoteListLoading(false)
    }).catch((error) => {
      if (controller.signal.aborted) return
      requestPendingRef.current = false
      setQuoteListError(readableApiError(error, '报价列表加载失败，请重试。'))
      setErrorUrl(listUrl)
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
      if (result.type === 'reload' && result.deselectIds) {
        const deselectIds = result.deselectIds
        setSelectedQuoteIds((current) => {
          if (!deselectIds.some((id) => current.has(id))) return current
          const next = new Set(current)
          for (const id of deselectIds) next.delete(id)
          return next
        })
      }
      if (result.type === 'reload' || requestPendingRef.current) {
        setResultUrl(null)
        scheduleRefresh()
        return
      }
      listViewRef.current = { ...listViewRef.current, rows: result.rows, summary: result.summary }
      setQuoteRows(result.rows)
      setQuoteSummary(result.summary)
    }
    const closeEvents = connectQuoteEventStream({
      url: withWorkspaceRecordScope('/api/quotes/events', scope),
      onUpdate: refresh,
      onScopeChange: () => {
        setSelectedQuoteIds(new Set())
        setSelectionResetKey((value) => value + 1)
        setResultUrl(null)
        scheduleRefresh()
      },
      onStatus: setEventStreamStatus,
      onReconnect: scheduleRefresh,
    })
    return () => {
      if (refreshTimerRef.current !== null) clearTimeout(refreshTimerRef.current)
      refreshTimerRef.current = null
      closeEvents()
    }
  }, [scope, scheduleRefresh, setSelectedQuoteIds])

  return {
    quoteRows: resultUrl === listUrl ? quoteRows : [],
    setQuoteRows,
    quoteTotal: resultUrl === listUrl ? quoteTotal : 0,
    quoteSummary: resultUrl === listUrl ? quoteSummary : emptyQuoteWorkspaceSummary,
    columnFilterFields: resultUrl === listUrl ? columnFilterFields : [],
    testTotal,
    selectionResetKey,
    quoteListError: errorUrl === listUrl ? quoteListError : null,
    quoteListLoading: quoteListLoading || (resultUrl !== listUrl && errorUrl !== listUrl),
    eventStreamStatus,
    listUrl,
    reloadQuoteList: useCallback(() => setReloadKey((value) => value + 1), []),
  }
}
