import { manualProductionErrorMessages } from '../../shared/manual-production-order-errors'
import { ApiError } from './apiClient'
import { readableApiError } from './errorMessages'

const attachmentSaveErrors: Record<string, string> = {
  production_order_resubmit_forbidden: '当前单据不能再次提交，请核对是否已作废、是否本人负责及是否具备建单权限。',
  production_order_attachment_too_large: '单个生产单附件不能超过 1024MB，请分批上传。',
  production_order_attachment_total_too_large: '同一生产单本次上传附件合计不能超过 1024MB，请分批上传。',
  production_order_synced_fields_readonly: '跟单 SKU、跟单生产要求和最终确认图片自动同步，不能单独修改；请维护对应的业务 SKU、业务生产要求或 CAD 图。',
  production_order_attachment_conflict: '图片已被其他操作修改，请重新读取并核对后再保存。',
  production_order_attachment_mutation_conflict: '本次图片保存编号已用于其他内容，请重新核对图片后再次保存。',
  production_order_attachment_intent_invalid: '图片保存资料不完整，请重新读取并核对后再保存。',
}

export function readableProductionOrderError(reason: unknown, fallback: string) {
  const message = reason instanceof ApiError ? attachmentSaveErrors[reason.code ?? ''] ?? manualProductionErrorMessages[reason.code ?? ''] : undefined
  if (message) return `${message}${reason instanceof ApiError && reason.requestId ? ` 请求 ID：${reason.requestId}` : ''}`
  return readableApiError(reason, fallback)
}
