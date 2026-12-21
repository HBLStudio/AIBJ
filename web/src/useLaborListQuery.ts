import { useCallback, useEffect, useRef, useState, type SetStateAction } from 'react'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { createLaborListRequest } from './laborListRequest'
import type { LaborListRecord, LaborQueueResponse } from './laborTypes'
import {
  activeWorkspaceSearchScope, parseWorkspaceListTimeCursor, rememberWorkspaceListPageCursor, workspaceListSearchParams,
  type WorkspaceColumnFilter, type WorkspaceFilterLogic, type WorkspaceListTimeCursor, type WorkspaceSortRule,
} from './workspaceListModel'

type Options = {
  page: number
  pageSize: number
  query: string
  searchScope?: string
  status: string
  category: string
  scope?: string
  filters: WorkspaceColumnFilter[]
  filterLogic?: WorkspaceFilterLogic
  sorts?: WorkspaceSortRule[]
  /** @deprecated Use sorts. */
  sort?: WorkspaceSortRule | null
  reloadKey: number
  onPageChange: (page: number) => void
  onAccessDenied?: () => void
}
type Snapshot = { url: string; data: LaborQueueResponse; page: number; pageSize: number }
const emptySummary: LaborQueueResponse['summary'] = { total: 0, byStatus: {} }

/** Keep a successful page and its query identity together, including successful empty pages. */
export function useLaborListQuery(options: Options) {
  const sorts = options.sorts ?? (options.sort ? [options.sort] : [])
  const filterLogic = options.filterLogic ?? 'and'
  const requestOptions = { ...options, searchScope: activeWorkspaceSearchScope(options.query, options.searchScope) }
  const filterKey = workspaceListSearchParams({ ...requestOptions, page: 1, filterLogic, sorts }).toString()
  const [cursors, setCursors] = useState<{ filterKey: string; pages: Record<number, WorkspaceListTimeCursor> }>({ filterKey, pages: {} })
  const cursor = !sorts.length && options.page > 1 && cursors.filterKey === filterKey ? cursors.pages[options.page] ?? null : null
  const url = `/api/labor-fee-confirmations?${workspaceListSearchParams({ ...requestOptions, filterLogic, sorts, cursor })}`
  const latest = useRef({ ...options, url, filterKey })
  latest.current = { ...options, url, filterKey }
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const snapshotRef = useRef(snapshot)
  snapshotRef.current = snapshot
  const [accessResetKey, setAccessResetKey] = useState(0)
  const [request, setRequest] = useState<{ url: string; loading: boolean; error: string | null }>({ url, loading: true, error: null })
  const [reader] = useState(() => createLaborListRequest<LaborQueueResponse>({
    success: (data) => {
      const requested = latest.current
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
      setRequest({ url: requested.url, loading: false, error: null })
    },
    denied: () => {
      setSnapshot(null)
      snapshotRef.current = null
      setCursors({ filterKey: latest.current.filterKey, pages: {} })
      setAccessResetKey(value => value + 1)
      latest.current.onAccessDenied?.()
    },
    failure: (reason) => {
      const requested = latest.current
      const previous = snapshotRef.current
      const fallback = !previous ? '工费列表加载失败，请重试。'
        : previous.url === requested.url ? '刷新未完成，当前内容未更新，请重试。' : '当前条件查询失败，请重试。'
      setRequest({ url: requested.url, loading: false, error: readableApiError(reason, fallback) })
    },
  }))

  const load = useCallback(async () => {
    const requested = latest.current
    setRequest({ url: requested.url, loading: true, error: null })
    await reader.load(
      signal => requestJson<LaborQueueResponse>(requested.url, { signal }),
      () => latest.current.url === requested.url,
    )
  }, [reader])

  useEffect(() => {
    void load()
    return () => reader.cancel()
  }, [url, options.reloadKey, load, reader])

  const hasCurrentResult = snapshot?.url === url
  const loading = request.url !== url || request.loading
  const error = request.url === url ? request.error : null
  const failed = Boolean(error)
  const phase: 'initial' | 'refresh' | 'query' = !snapshot ? 'initial' : hasCurrentResult ? 'refresh' : 'query'
  const data = hasCurrentResult ? snapshot.data : null
  const setRecords = useCallback((action: SetStateAction<LaborListRecord[]>) => {
    setSnapshot((previous) => previous ? {
      ...previous,
      data: { ...previous.data, records: typeof action === 'function' ? action(previous.data.records) : action },
    } : previous)
  }, [])

  return {
    load, loading, failed, error, phase, hasCurrentResult, setRecords, accessResetKey, handleAccessDenied: reader.denyAccess,
    records: data?.records ?? [],
    canUpdateLabor: data?.canUpdateLabor === true,
    summary: data?.summary ?? emptySummary,
    testTotal: snapshot?.data.testTotal,
    total: data ? data.total ?? data.records.length : 0,
    columnFilterFields: data?.columnFilterFields ?? [],
    resultPage: hasCurrentResult ? snapshot.page : options.page,
    resultPageSize: hasCurrentResult ? snapshot.pageSize : options.pageSize,
  }
}
