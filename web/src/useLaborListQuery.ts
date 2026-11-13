import { useCallback, useEffect, useRef, useState, type SetStateAction } from 'react'
import { requestJson } from './apiClient'
import type { LaborListRecord, LaborQueueResponse } from './laborTypes'
import {
  parseWorkspaceListTimeCursor, rememberWorkspaceListPageCursor, workspaceListSearchParams,
  type WorkspaceColumnFilter, type WorkspaceListTimeCursor, type WorkspaceSort,
} from './workspaceListModel'

type Options = {
  page: number
  pageSize: number
  query: string
  status: string
  category: string
  scope?: string
  filters: WorkspaceColumnFilter[]
  sort: WorkspaceSort | null
  reloadKey: number
  onPageChange: (page: number) => void
}
type Snapshot = { url: string; data: LaborQueueResponse; page: number; pageSize: number }
const emptySummary: LaborQueueResponse['summary'] = { total: 0, byStatus: {} }

/** Keep a successful page and its query identity together, including successful empty pages. */
export function useLaborListQuery(options: Options) {
  const { page, pageSize, sort } = options
  const filterKey = workspaceListSearchParams({ ...options, page: 1 }).toString()
  const [cursors, setCursors] = useState<{ filterKey: string; pages: Record<number, WorkspaceListTimeCursor> }>({ filterKey, pages: {} })
  const cursor = !sort && page > 1 && cursors.filterKey === filterKey ? cursors.pages[page] ?? null : null
  const url = `/api/labor-fee-confirmations?${workspaceListSearchParams({ ...options, cursor })}`
  const latest = useRef({ ...options, url, filterKey })
  latest.current = { ...options, url, filterKey }
  const controller = useRef<AbortController | null>(null)
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [request, setRequest] = useState({ url, loading: true, error: false })

  const load = useCallback(async () => {
    controller.current?.abort()
    const current = new AbortController()
    controller.current = current
    const requested = latest.current
    setRequest({ url: requested.url, loading: true, error: false })
    const isCurrent = () => !current.signal.aborted && controller.current === current && latest.current.url === requested.url
    try {
      const data = await requestJson<LaborQueueResponse>(requested.url, { signal: current.signal })
      if (!isCurrent()) return
      const total = data.total ?? data.records.length
      const lastPage = Math.max(1, Math.ceil(total / requested.pageSize))
      // Re-fetch a valid page before publishing its count, numbering or rows.
      if (requested.page > lastPage) {
        requested.onPageChange(lastPage)
        return
      }
      setSnapshot({ url: requested.url, data, page: requested.page, pageSize: requested.pageSize })
      setCursors((previous) => ({
        filterKey: requested.filterKey,
        pages: rememberWorkspaceListPageCursor(
          previous.filterKey === requested.filterKey ? previous.pages : {},
          requested.page, parseWorkspaceListTimeCursor(data.nextCursor),
        ),
      }))
      setRequest({ url: requested.url, loading: false, error: false })
    } catch {
      if (isCurrent()) setRequest({ url: requested.url, loading: false, error: true })
    }
  }, [])

  useEffect(() => {
    void load()
    return () => controller.current?.abort()
  }, [url, options.reloadKey, load])

  const hasCurrentResult = snapshot?.url === url
  const loading = request.url !== url || request.loading
  const failed = request.url === url && request.error
  const phase: 'initial' | 'refresh' | 'query' = !snapshot ? 'initial' : hasCurrentResult ? 'refresh' : 'query'
  const data = hasCurrentResult ? snapshot.data : null
  const setRecords = useCallback((action: SetStateAction<LaborListRecord[]>) => {
    setSnapshot((previous) => previous ? {
      ...previous,
      data: { ...previous.data, records: typeof action === 'function' ? action(previous.data.records) : action },
    } : previous)
  }, [])

  return {
    load, loading, failed, phase, hasCurrentResult, setRecords,
    records: data?.records ?? [],
    summary: data?.summary ?? emptySummary,
    testTotal: snapshot?.data.testTotal,
    total: data ? data.total ?? data.records.length : 0,
    columnFilterFields: data?.columnFilterFields ?? [],
    resultPage: hasCurrentResult ? snapshot.page : page,
    resultPageSize: hasCurrentResult ? snapshot.pageSize : pageSize,
  }
}
