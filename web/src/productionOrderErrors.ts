import { manualProductionErrorMessages } from '../../shared/manual-production-order-errors'
import { ApiError } from './apiClient'
import { readableApiError } from './errorMessages'

const attachmentSaveErrors: Record<string, string> = {
  production_order_attachment_conflict: '图片已被其他操作修改，请重新读取并核对后再保存。',
  production_order_attachment_mutation_conflict: '本次图片保存编号已用于其他内容，请重新核对图片后再次保存。',
  production_order_attachment_intent_invalid: '图片保存资料不完整，请重新读取并核对后再保存。',
}

export function readableProductionOrderError(reason: unknown, fallback: string) {
  const message = reason instanceof ApiError ? attachmentSaveErrors[reason.code ?? ''] ?? manualProductionErrorMessages[reason.code ?? ''] : undefined
  if (message) return `${message}${reason instanceof ApiError && reason.requestId ? ` 请求 ID：${reason.requestId}` : ''}`
  return readableApiError(reason, fallback)
}
