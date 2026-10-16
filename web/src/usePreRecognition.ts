import { useCallback, useEffect, useRef, useState } from 'react'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import {
  parsePreRecognitionSnapshot,
  preRecognitionFormDescription,
  type PreRecognitionSnapshot,
  type PreRecognitionStatus,
} from './preRecognition'
import { connectQuoteEventStream } from './quoteEvents'
import type { ImportedProduct } from './quoteImport'
import { draftImageToUploadFile } from './quoteSubmissionImages'

export type PreRecognitionRowState = {
  jobId: string
  status: PreRecognitionStatus
  hint: string
}

const POLL_MS = 3_000

export function usePreRecognition(onRecognized: (clientProductId: string, description: string) => void) {
  const [rows, setRows] = useState<Record<string, PreRecognitionRowState>>({})
  const [busyIds, setBusyIds] = useState<Record<string, true>>({})
  const rowsRef = useRef(rows)
  const onRecognizedRef = useRef(onRecognized)
  const starting = useRef(new Set<string>())
  rowsRef.current = rows
  onRecognizedRef.current = onRecognized

  const applySnapshot = useCallback((snapshot: PreRecognitionSnapshot) => {
    setRows((current) => ({
      ...current,
      [snapshot.clientProductId]: {
        jobId: snapshot.jobId,
        status: snapshot.status,
        hint: snapshot.status === 'failed' ? '识别失败，请重试。' : snapshot.status === 'completed' ? '已写入补充描述。' : '识别中，完成后会覆盖补充描述。',
      },
    }))
    if (snapshot.status !== 'completed') return
    const description = preRecognitionFormDescription(snapshot.outputResult)
    if (description) onRecognizedRef.current(snapshot.clientProductId, description)
  }, [])

  useEffect(() => {
    return connectQuoteEventStream({
      url: '/api/quotes/events',
      onUpdate: () => undefined,
      extraEvents: {
        'pre_recognition.updated': (event) => {
          try {
            const snapshot = parsePreRecognitionSnapshot(JSON.parse(event.data))
            if (snapshot) applySnapshot(snapshot)
          } catch {
            // Ignore a malformed event; the poll below still reads the job.
          }
        },
      },
    })
  }, [applySnapshot])

  useEffect(() => {
    const timer = window.setInterval(() => {
      const inflight = Object.values(rowsRef.current).filter((row) => row.status === 'pending' || row.status === 'waiting_ai')
      for (const row of inflight) {
        void requestJson<PreRecognitionSnapshot>(`/api/quotes/pre-recognition/${encodeURIComponent(row.jobId)}`)
          .then((snapshot) => {
            const parsed = parsePreRecognitionSnapshot(snapshot)
            if (parsed) applySnapshot(parsed)
          })
          .catch(() => undefined)
      }
    }, POLL_MS)
    return () => window.clearInterval(timer)
  }, [applySnapshot])

  const start = useCallback(async (product: ImportedProduct) => {
    if (!product.images.length) return '请补充至少一张产品图片。'
    const current = rowsRef.current[product.id]
    if (starting.current.has(product.id) || current?.status === 'pending' || current?.status === 'waiting_ai') return null
    starting.current.add(product.id)
    setBusyIds((currentIds) => ({ ...currentIds, [product.id]: true }))
    try {
      const form = new FormData()
      form.append('clientProductId', product.id)
      form.append('description', product.productionRequirement.trim())
      for (const [index, image] of product.images.entries()) {
        const file = await draftImageToUploadFile(image, `image-${index}.png`)
        form.append('image', file, image.name || file.name)
      }
      const snapshot = await requestJson<PreRecognitionSnapshot>('/api/quotes/pre-recognition', { method: 'POST', body: form })
      const parsed = parsePreRecognitionSnapshot(snapshot)
      if (!parsed) throw new Error('识别请求返回无效，请稍后重试。')
      applySnapshot(parsed)
      return null
    } catch (error) {
      const message = readableApiError(error, '生产要求预识别失败，请稍后重试。')
      setRows((currentRows) => ({
        ...currentRows,
        [product.id]: { jobId: currentRows[product.id]?.jobId ?? '', status: 'failed', hint: message },
      }))
      return message
    } finally {
      starting.current.delete(product.id)
      setBusyIds((currentIds) => {
        const next = { ...currentIds }
        delete next[product.id]
        return next
      })
    }
  }, [applySnapshot])

  return { rows, busyIds, start }
}
