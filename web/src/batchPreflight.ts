import { requestJson } from './apiClient'

export type BatchPreflightAction =
  | 'contract.export'
  | 'production.update_labor'
  | 'contract.return'
  | 'production.confirm_supplier'
  | 'quote.submit'
  | 'quote.urgent_submit'
  | 'quote.create_production'

export type BatchPreflightEligibleItem = {
  id: string
  businessNo: string
  sku: string
}

export type BatchPreflightIneligibleItem = {
  id: string
  businessNo: string
  sku: string
  reason: string
  ownerName?: string | null
  detailUrl?: string
}

export type BatchPreflightResult = {
  action: BatchPreflightAction
  total: number
  eligible: BatchPreflightEligibleItem[]
  ineligible: BatchPreflightIneligibleItem[]
}

export async function requestBatchPreflight(
  action: BatchPreflightAction,
  ids: string[],
  signal?: AbortSignal,
): Promise<BatchPreflightResult> {
  return requestJson<BatchPreflightResult>('/api/batch-preflight', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action, ids }),
    signal,
  })
}
