import { quoteIsUrgent } from '../../shared/quote-urgent'
import { requestJson } from './apiClient'
import { runMutationWithReadReconciliation } from './mutationReconcile'
import type { QuoteRow } from './quoteTypes'

export type QuoteWorkflowAction = 'submit_review' | 'approve' | 'return' | 'transfer' | 'urgent'

export type QuoteActionBody = {
  action: QuoteWorkflowAction
  reason?: string
  targetUnionId?: string
  urgent?: boolean
}

function quoteActionCommitted(quote: QuoteRow, body: QuoteActionBody) {
  if (body.action === 'submit_review') return quote.status === '报价审核' && (!body.urgent || quoteIsUrgent(quote.status, quote.urgentAt))
  if (body.action === 'approve') return quote.status === '审核通过'
  if (body.action === 'return') return quote.status === '退回业务'
  if (body.action === 'transfer') {
    const target = body.targetUnionId?.trim() ?? ''
    return Boolean(target) && (quote.quoterUnionId ?? '') === target
  }
  if (body.action === 'urgent') return quoteIsUrgent(quote.status, quote.urgentAt)
  return false
}

export function requestQuoteActionWithReconciliation(recordId: string, body: QuoteActionBody) {
  return runMutationWithReadReconciliation(
    () => requestJson(`/api/quotes/${encodeURIComponent(recordId)}/actions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    () => requestJson<QuoteRow>(`/api/quotes/${encodeURIComponent(recordId)}`),
    (quote) => quoteActionCommitted(quote, body),
  )
}
