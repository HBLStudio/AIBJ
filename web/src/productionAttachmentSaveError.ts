import { RequestConnectionError, RequestTimeoutError, ResponseBodyTooLargeError } from './apiClient'
import { readableProductionOrderError } from './productionOrderErrors'

export function productionAttachmentSaveError(reason: unknown) {
  if (reason instanceof RequestTimeoutError || reason instanceof RequestConnectionError) {
    const message = reason instanceof RequestTimeoutError
      ? '等待保存结果超时，结果尚未确认；图片草稿已保留，请重试同一次保存。'
      : '未能连接保存服务，图片草稿已保留，请稍后重试。'
    return message + (reason.requestId ? ` 请求 ID：${reason.requestId}` : '')
  }
  return reason instanceof Error && !('status' in reason) && !(reason instanceof ResponseBodyTooLargeError) ? reason.message
    : readableProductionOrderError(reason, '附件保存失败，文件已保留，请点击保存重试。')
}
