import { useCallback, useEffect, useRef } from 'react'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { useSupplierRosterChanges } from './useSupplierRosterChanges'

export function useWorkspaceListRequest<T>(options: {
  url: string
  reloadKey?: number
  supplierRosterUpdates?: boolean
  onData: (data: T) => void
  setLoading: (loading: boolean) => void
  setError: (error: string | null) => void
  errorMessage: string
}) {
  const latest = useRef(options)
  latest.current = options
  const controller = useRef<AbortController | null>(null)
  const load = useCallback(async () => {
    controller.current?.abort()
    const current = new AbortController()
    controller.current = current
    const { url, onData, setLoading, setError, errorMessage } = latest.current
    setLoading(true)
    setError(null)
    try {
      const result = await requestJson<T>(url, { signal: current.signal })
      if (!current.signal.aborted) onData(result)
    } catch (reason) {
      if (!current.signal.aborted) setError(readableApiError(reason, errorMessage))
    } finally {
      if (!current.signal.aborted) setLoading(false)
    }
  }, [])
  useEffect(() => {
    void load()
    return () => controller.current?.abort()
  }, [options.url, options.reloadKey, load])
  useSupplierRosterChanges(() => { void load() }, options.supplierRosterUpdates ?? false)
  return load
}
