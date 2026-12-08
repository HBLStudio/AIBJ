import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { ApiError, requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { applyQuoteListSseEvent, parseQuoteListSseEvent } from './quoteListEventPatch'
import { connectQuoteEventStream } from './quoteEvents'
import { activeWorkspaceSearchScope } from './workspaceListModel'
import { withWorkspaceRecordScope } from './workspaceRecordScope'
import type { QuoteRow } from './quoteTypes'
import type { QuoteListColumnFilter, QuoteListColumnFilterField, QuoteListColumnFilterMeta } from './QuoteListColumnFilter'
import type { WorkspaceFilterLogic, WorkspaceSortRule } from './workspaceListModel'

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
  searchScope = 'all',
  status,
  scope = '',
  columnFilters,
  filterLogic,
  sorts,
  setSelectedQuoteIds,
}: {
  page: number
  pageSize: number
  query: string
  searchScope?: string
  status: string
  scope?: string
  columnFilters: QuoteListColumnFilter[]
  filterLogic: WorkspaceFilterLogic
  sorts: WorkspaceSortRule[]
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
  const refreshRequestedRef = useRef(false)
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const scheduleRefresh = useCallback(() => {
    refreshRequestedRef.current = true
    if (requestPendingRef.current || refreshTimerRef.current !== null) return
    refreshTimerRef.current = setTimeout(() => {
      refreshTimerRef.current = null
      refreshRequestedRef.current = false
      requestPendingRef.current = true
      setReloadKey((value) => value + 1)
    }, 80)
  }, [])
  const restartRefresh = useCallback(() => {
    activeControllerRef.current?.abort()
    activeControllerRef.current = null
    requestPendingRef.current = false
    scheduleRefresh()
  }, [scheduleRefresh])

  const listUrl = useMemo(() => {
    const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize), query, status })
    const appliedScope = activeWorkspaceSearchScope(query, searchScope)
    if (appliedScope && appliedScope !== 'all') params.set('searchScope', appliedScope)
    if (scope === 'test') params.set('scope', 'test')
    if (columnFilters.length) params.set('columnFilters', JSON.stringify(columnFilters))
    if (filterLogic === 'or' && columnFilters.length) params.set('columnFilterLogic', 'or')
    if (sorts.length) {
      params.set('sortRules', JSON.stringify(sorts))
      params.set('sortField', sorts[0]!.field)
      params.set('sortDirection', sorts[0]!.direction)
    }
    return `/api/quotes?${params.toString()}`
  }, [page, pageSize, query, searchScope, status, scope, columnFilters, filterLogic, sorts])

  const sortField = (sorts[0]?.field as QuoteListColumnFilterField | undefined) ?? ''
  const listViewRef = useRef({ rows: quoteRows, summary: quoteSummary, status, scope, query, columnFilters, sortField })
  listViewRef.current = { rows: quoteRows, summary: quoteSummary, status, scope, query, columnFilters, sortField }

  useEffect(() => {
    if (refreshTimerRef.current !== null) clearTimeout(refreshTimerRef.current)
    refreshTimerRef.current = null
    const controller = new AbortController()
    activeControllerRef.current = controller
    requestPendingRef.current = true
    refreshRequestedRef.current = false
    setQuoteListLoading(true)
    setQuoteListError(null)
    void requestJson<{ quotes: QuoteRow[]; total?: number; testTotal?: number; summary?: QuoteWorkspaceSummary; columnFilterFields?: QuoteListColumnFilterMeta[] }>(listUrl, { signal: controller.signal }).then((payload) => {
      if (controller.signal.aborted) return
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
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
        setResultUrl(null)
        setQuoteRows([])
        setQuoteTotal(0)
        setTestTotal(undefined)
        setQuoteSummary(emptyQuoteWorkspaceSummary)
        setColumnFilterFields([])
        listViewRef.current = { ...listViewRef.current, rows: [], summary: emptyQuoteWorkspaceSummary }
        setSelectedQuoteIds(new Set())
        setSelectionResetKey((value) => value + 1)
      }
      setQuoteListError(readableApiError(error, '报价列表加载失败，请重试。'))
      setErrorUrl(listUrl)
      setQuoteListLoading(false)
    }).finally(() => {
      if (controller.signal.aborted || activeControllerRef.current !== controller) return
      activeControllerRef.current = null
      requestPendingRef.current = false
      if (refreshRequestedRef.current) scheduleRefresh()
    })
    return () => { controller.abort() }
  }, [listUrl, reloadKey, scheduleRefresh, setSelectedQuoteIds])

  useEffect(() => {
    const refresh = (event: MessageEvent<string>) => {
      const parsed = parseQuoteListSseEvent(event.data)
      if (!parsed) return
      const result = applyQuoteListSseEvent(listViewRef.current, parsed)
      if (result.type === 'ignore') return
      if (result.type === 'reload' && result.deselectIds) {
        const deselectIds = result.deselectIds
        const invalidated = new Set(deselectIds)
        const rows = listViewRef.current.rows.filter((row) => !invalidated.has(row.localId ?? '') && !invalidated.has(row.feishuRecordId ?? ''))
        listViewRef.current = { ...listViewRef.current, rows }
        setQuoteRows(rows)
        setQuoteListLoading(true)
        setSelectionResetKey((value) => value + 1)
        setSelectedQuoteIds((current) => {
          if (!deselectIds.some((id) => current.has(id))) return current
          const next = new Set(current)
          for (const id of deselectIds) next.delete(id)
          return next
        })
        restartRefresh()
        return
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
      url: withWorkspaceRecordScope('/api/quotes/events', scope),
      onUpdate: refresh,
      onScopeChange: () => {
        setSelectedQuoteIds(new Set())
        setSelectionResetKey((value) => value + 1)
        setResultUrl(null)
        listViewRef.current = { ...listViewRef.current, rows: [] }
        setQuoteRows([])
        restartRefresh()
      },
      onStatus: setEventStreamStatus,
      // Re-read after ready without aborting the active request; scheduleRefresh
      // waits for the server's visibility snapshot and coalesces any pending refresh.
      extraEvents: { ready: scheduleRefresh },
    })
    return () => {
      if (refreshTimerRef.current !== null) clearTimeout(refreshTimerRef.current)
      refreshTimerRef.current = null
      closeEvents()
    }
  }, [scope, scheduleRefresh, restartRefresh, setSelectedQuoteIds])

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
