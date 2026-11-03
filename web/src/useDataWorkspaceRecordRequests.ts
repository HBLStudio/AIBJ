import { useCallback, useRef, type Dispatch, type SetStateAction } from 'react'
import { ApiError, requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { applyDataWorkspaceDuplicateMarks } from '../../shared/data-workspace-duplicate'
import { buildRecordsUrl, type DataTable, type ListResponse } from './dataWorkspaceListModel'
import type { ReferenceTableFilterField } from './ReferenceTableFilters'
import type { DataWorkspaceViewState } from './dataWorkspaceViewStore'

export function useDataWorkspaceRecordRequests({ applyIncomingTables, setList, setLoading, setLoadingMore, setError, setFilterFields }: {
  applyIncomingTables: (tables: DataTable[]) => DataTable[]
  setList: Dispatch<SetStateAction<ListResponse | null>>
  setLoading: (loading: boolean) => void
  setLoadingMore: (loading: boolean) => void
  setError: (error: string | null) => void
  setFilterFields: (fields: ReferenceTableFilterField[]) => void
}) {
  const loadControllerRef = useRef<AbortController | null>(null)
  const columnsByTable = useRef<Record<string, string[]>>({})
  const pageRef = useRef(1)
  const cancelLoad = useCallback(() => loadControllerRef.current?.abort(), [])
  const load = useCallback(async (table: string | null, page: number, state: DataWorkspaceViewState, append: boolean) => {
    loadControllerRef.current?.abort()
    const controller = new AbortController()
    loadControllerRef.current = controller
    if (append) setLoadingMore(true)
    else {
      setLoading(true)
      setList((current) => current?.category === table
        ? { ...current, records: [], total: 0, hasMore: false }
        : current)
    }
    setError(null)
    try {
      const tablePayload = await requestJson<{ tables: DataTable[] }>('/api/data/tables', { signal: controller.signal })
      if (controller.signal.aborted) return
      const orderedTables = applyIncomingTables(tablePayload.tables)
      const nextCategory = table && orderedTables.some((item) => item.category === table)
        ? table
        : orderedTables[0]?.category
      if (!nextCategory) {
        setList(null)
        return
      }
      const records = await requestJson<ListResponse>(buildRecordsUrl(nextCategory, page, state), { signal: controller.signal })
      if (controller.signal.aborted) return
      if (records.columns.length) columnsByTable.current[nextCategory] = records.columns
      if (records.filterFields?.length) setFilterFields(records.filterFields)
      pageRef.current = records.page
      setList((current) => {
        if (!append || !current || current.category !== records.category) return records
        const seen = new Set(current.records.map((item) => item.id))
        return { ...records, records: [...current.records, ...records.records.filter((item) => !seen.has(item.id))] }
      })
    } catch (reason) {
      if (controller.signal.aborted) return
      if (reason instanceof ApiError && (reason.status === 401 || reason.status === 403)) setList(null)
      setError(readableApiError(reason, '参考表暂时不可用，请稍后重试。'))
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false)
        setLoadingMore(false)
      }
    }
  }, [applyIncomingTables, setError, setFilterFields, setList, setLoading, setLoadingMore])


  const refreshDuplicateMarks = useCallback(async (table: string, fields: string[]) => {
    try {
      if (!fields.length) {
        setList((current) => {
          if (!current || current.category !== table) return current
          return { ...current, records: applyDataWorkspaceDuplicateMarks(current.records, []) }
        })
        return
      }
      const params = new URLSearchParams({ duplicateKeyFields: JSON.stringify(fields) })
      const payload = await requestJson<{ ids: string[] }>(`/api/data/tables/${encodeURIComponent(table)}/duplicate-marks?${params}`)
      setList((current) => {
        if (!current || current.category !== table) return current
        return { ...current, records: applyDataWorkspaceDuplicateMarks(current.records, payload.ids) }
      })
    } catch {
      // Marks are derived; the next list load will refresh them.
    }
  }, [setList])


  return { load, refreshDuplicateMarks, cancelLoad, columnsByTable, pageRef }
}
