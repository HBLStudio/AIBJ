import { manualProductionErrorMessages } from '../../shared/manual-production-order-errors'
import { ApiError } from './apiClient'
import { readableApiError } from './errorMessages'

export function readableProductionOrderError(reason: unknown, fallback: string) {
  const message = reason instanceof ApiError ? manualProductionErrorMessages[reason.code ?? ''] : undefined
  if (message) return `${message}${reason instanceof ApiError && reason.requestId ? ` 请求 ID：${reason.requestId}` : ''}`
  return readableApiError(reason, fallback)
}
