import { useCallback, useEffect, useRef, useState, type SetStateAction } from 'react'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { useSupplierRosterChanges } from './useSupplierRosterChanges'
import type { ProductionListResponse } from './productionWorkspaceTypes'

/** A page is only published together with the exact conditions that produced it. */
export function useProductionListQuery(urlFor: (previous: ProductionListResponse | null) => string, onPageChange: (page: number) => void) {
  const [snapshot, setSnapshot] = useState<{ url: string; data: ProductionListResponse } | null>(null)
  const url = urlFor(snapshot?.data ?? null)
  const latest = useRef(url)
  latest.current = url
  const changePage = useRef(onPageChange)
  changePage.current = onPageChange
  const controller = useRef<AbortController | null>(null)
  const [request, setRequest] = useState({ url, loading: true, error: null as string | null })
  const load = useCallback(async () => {
    controller.current?.abort()
    const current = new AbortController()
    controller.current = current
    const requestedUrl = latest.current
    const isCurrent = () => !current.signal.aborted && controller.current === current && latest.current === requestedUrl
    setRequest({ url: requestedUrl, loading: true, error: null })
    try {
      const data = await requestJson<ProductionListResponse>(requestedUrl, { signal: current.signal })
      if (!isCurrent()) return
      const params = new URLSearchParams(requestedUrl.split('?')[1])
      const lastPage = Math.max(1, Math.ceil(data.total / Number(params.get('pageSize') || 10)))
      if (Number(params.get('page') || 1) > lastPage) { changePage.current(lastPage); return }
      setSnapshot({ url: requestedUrl, data })
      setRequest({ url: requestedUrl, loading: false, error: null })
    } catch (reason) {
      if (isCurrent()) setRequest({ url: requestedUrl, loading: false, error: readableApiError(reason, '生产单列表加载失败，请稍后重试。') })
    }
  }, [])
  useEffect(() => {
    void load()
    return () => controller.current?.abort()
  }, [url, load])
  useSupplierRosterChanges(() => { void load() }, true)
  const setData = useCallback((action: SetStateAction<ProductionListResponse | null>) => {
    setSnapshot((previous) => {
      if (!previous) return previous
      const data = typeof action === 'function' ? action(previous.data) : action
      return data ? { ...previous, data } : null
    })
  }, [])
  return {
    // Retain layout/permission metadata while querying, never render its old rows.
    data: snapshot?.data ?? null,
    hasCurrentResult: snapshot?.url === url,
    loading: request.url !== url || request.loading,
    error: request.url === url ? request.error : null,
    setData, load, url,
  }
}
