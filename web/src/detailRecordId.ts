import { useEffect, useRef } from 'react'
import { businessRecordModule } from '../../shared/business-record-id'
import { looksLikeLocalUuid, publicRecordLabel } from '../../shared/job-labels'

export const PUBLIC_RECORD_ID_RETRY_MS = [1500, 5000, 15000] as const

export type BitableRecordReference = { id: string; url: string | null }

export function detailPublicRecordId(...values: Array<string | null | undefined>) {
  for (const value of values) {
    const id = publicRecordLabel(value)
    if (id) return id
  }
  return null
}

export function shouldCanonicalizeDetailId(currentId: string | null | undefined, publicId: string | null | undefined) {
  return Boolean(currentId && publicId && (looksLikeLocalUuid(currentId) || businessRecordModule(publicId)) && currentId !== publicId)
}

export function quoteDetailPath(recordId: string) {
  return `/quotes/${encodeURIComponent(recordId)}`
}

export function laborDetailPath(recordId: string) {
  return `/labor-fee/${encodeURIComponent(recordId)}`
}

export function contractDetailPath(recordId: string) {
  return `/supplier-contracts/${encodeURIComponent(recordId)}`
}

export function useResolveFeishuRecordId(options: {
  enabled: boolean
  routeId: string | null
  fetcher: (id: string) => Promise<string | null>
  onResolved: (id: string) => void
}) {
  const fetcherRef = useRef(options.fetcher)
  const onResolvedRef = useRef(options.onResolved)
  fetcherRef.current = options.fetcher
  onResolvedRef.current = options.onResolved

  useEffect(() => {
    if (!options.enabled || !options.routeId) return
    const routeId = options.routeId
    let cancelled = false
    const timers = PUBLIC_RECORD_ID_RETRY_MS.map((delay) => window.setTimeout(() => {
      void fetcherRef.current(routeId).then((id) => {
        if (cancelled || !id) return
        onResolvedRef.current(id)
      }).catch(() => undefined)
    }, delay))
    return () => {
      cancelled = true
      for (const timer of timers) window.clearTimeout(timer)
    }
  }, [options.enabled, options.routeId])
}
