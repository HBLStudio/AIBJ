import { useRef, useState } from 'react'
import { bulkQuoteCreateConfirmMessage, releaseProductImages, type ImportedProduct } from './quoteImport'
import type { FieldErrors } from './NewQuoteProductCard'
import { PRE_RECOGNITION_SUBMIT_BLOCKED } from './preRecognition'
import { quoteProductFieldErrors, type QuoteCreationSubmit, type QuoteCreationResult } from './quoteCreationResult'

export function useNewQuoteSubmit({ products, recognitionRunning, onSubmit, setProducts, setError, setFieldErrors }: {
  products: ImportedProduct[]
  recognitionRunning: (id: string) => boolean
  onSubmit: QuoteCreationSubmit
  setProducts: React.Dispatch<React.SetStateAction<ImportedProduct[]>>
  setError: (error: string) => void
  setFieldErrors: (errors: Record<string, FieldErrors>) => void
}) {
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [result, setResult] = useState<QuoteCreationResult | null>(null)
  const pending = useRef(false)
  const submit = async (confirmed = false) => {
    if (pending.current) return
    if (products.some((product) => recognitionRunning(product.id))) {
      setBulkConfirmOpen(false); setError(PRE_RECOGNITION_SUBMIT_BLOCKED); return
    }
    if (!products.length) { setError('请先添加至少一个产品。'); return }
    const errors = Object.fromEntries(products.map((product) => [product.id, quoteProductFieldErrors(product)]))
    setFieldErrors(errors)
    if (!confirmed && bulkQuoteCreateConfirmMessage(products.length)) {
      setError(''); setBulkConfirmOpen(true); return
    }
    setBulkConfirmOpen(false); setError(''); setResult(null)
    pending.current = true; setSubmitting(true)
    try {
      const next = await onSubmit(products)
      const saved = new Set(next.savedProductIds)
      releaseProductImages(products.filter((product) => saved.has(product.id)))
      setProducts((current) => current.filter((product) => !saved.has(product.id)))
      setResult(next)
    } catch (reason) { setError(reason instanceof Error ? reason.message : '报价提交失败，请重试。') }
    finally { pending.current = false; setSubmitting(false) }
  }
  return { bulkConfirmOpen, setBulkConfirmOpen, submit, submitting, result }
}
