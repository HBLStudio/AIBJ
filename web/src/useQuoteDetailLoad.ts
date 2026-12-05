import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { quoteIsUrgent } from '../../shared/quote-urgent'
import { requestJson } from './apiClient'
import { detailPublicRecordId, quoteDetailPath, shouldCanonicalizeDetailId } from './detailRecordId'
import { readableApiError } from './errorMessages'
import { useOperationNotify } from './OperationCenter'
import { isQuoteRecognizing, QUOTE_RECOGNITION_BLOCKED_MESSAGE, quoteListReturnPath } from './quoteRecognitionUi'
import type { QuoteRow } from './quoteTypes'
import { DETAIL_UNAVAILABLE_MESSAGE, isDetailUnavailableError } from './workspaceReturnPath'
import { withWorkspaceRecordScope } from './workspaceRecordScope'

export function useQuoteDetailLoad({ quoteId, markRecognitionViewed, resetDraft, embedded = false, reloadTick = 0, onRecordIdChange, onLegacyQuoteChange, onUrgentChange }: {
  quoteId: string | null
  markRecognitionViewed: boolean
  resetDraft: () => void
  embedded?: boolean
  reloadTick?: number
  onRecordIdChange?: (id: string | null) => void
  onLegacyQuoteChange?: (legacy: { id: string; url: string } | null) => void
  onUrgentChange?: (urgent: boolean) => void
}) {
  const location = useLocation()
  const locationStateRef = useRef(location.state)
  locationStateRef.current = location.state
  const navigate = useNavigate()
  const notify = useOperationNotify()
  const notifyRef = useRef(notify)
  const resetDraftRef = useRef(resetDraft)
  notifyRef.current = notify
  resetDraftRef.current = resetDraft
  const [quote, setQuote] = useState<QuoteRow | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [persistedMaterialStyle, setPersistedMaterialStyle] = useState({ material: '', style: '' })

  useEffect(() => {
    if (!quoteId) {
      if (embedded) {
        setError(DETAIL_UNAVAILABLE_MESSAGE)
        setQuote(null)
        setLoading(false)
        return
      }
      notifyRef.current('info', DETAIL_UNAVAILABLE_MESSAGE)
      navigate(quoteListReturnPath(locationStateRef.current), { replace: true })
      return
    }
    let cancelled = false
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    setQuote(null)
    resetDraftRef.current()
    onRecordIdChange?.(null)
    onLegacyQuoteChange?.(null)
    onUrgentChange?.(false)
    requestJson<QuoteRow>(`/api/quotes/${encodeURIComponent(quoteId)}`, { signal: controller.signal })
      .then((nextQuote) => {
        if (cancelled) return
        if (isQuoteRecognizing(nextQuote)) {
          if (embedded) {
            setError(QUOTE_RECOGNITION_BLOCKED_MESSAGE)
            setQuote(null)
            setLoading(false)
            return
          }
          notifyRef.current('info', QUOTE_RECOGNITION_BLOCKED_MESSAGE)
          navigate(quoteListReturnPath(locationStateRef.current), { replace: true })
          return
        }
        if (!embedded && shouldCanonicalizeDetailId(quoteId, nextQuote.businessId ?? nextQuote.feishuRecordId)) {
          navigate(withWorkspaceRecordScope(quoteDetailPath((nextQuote.businessId ?? nextQuote.feishuRecordId)!), nextQuote.recordScope), { replace: true, state: locationStateRef.current })
          return
        }
        setQuote(nextQuote)
        setPersistedMaterialStyle({ material: nextQuote.material ?? '', style: nextQuote.style ?? '' })
        onRecordIdChange?.(detailPublicRecordId(nextQuote.businessId, nextQuote.feishuRecordId, nextQuote.localId))
        onUrgentChange?.(quoteIsUrgent(nextQuote.status, nextQuote.urgentAt))
        const legacyId = nextQuote.legacySystemId?.trim() ?? ''
        const legacyUrl = nextQuote.legacyQuoteUrl?.trim() ?? ''
        onLegacyQuoteChange?.(legacyId && legacyUrl ? { id: legacyId, url: legacyUrl } : null)
        if (markRecognitionViewed && nextQuote.recognitionStatus === '识别成功') {
          void requestJson(`/api/quotes/${encodeURIComponent(quoteId)}/recognition-view`, { method: 'POST' }).catch(() => undefined)
        }
        setError(null)
        setLoading(false)
      })
      .catch((reason) => {
        if (cancelled) return
        if (isDetailUnavailableError(reason)) {
          if (embedded) {
            setError(DETAIL_UNAVAILABLE_MESSAGE)
            setQuote(null)
            setLoading(false)
            return
          }
          notifyRef.current('info', DETAIL_UNAVAILABLE_MESSAGE)
          navigate(quoteListReturnPath(locationStateRef.current), { replace: true })
          return
        }
        setError(readableApiError(reason, '无法连接报价服务'))
        setQuote(null)
        setLoading(false)
      })
    return () => {
      cancelled = true
      controller.abort()
      onRecordIdChange?.(null)
      onLegacyQuoteChange?.(null)
      onUrgentChange?.(false)
    }
  }, [quoteId, embedded, reloadTick, onRecordIdChange, onLegacyQuoteChange, onUrgentChange, markRecognitionViewed, navigate])

  return { quote, setQuote, loading, error, persistedMaterialStyle, setPersistedMaterialStyle }
}
