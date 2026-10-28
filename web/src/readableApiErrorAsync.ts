import { ApiError } from './apiClient'

export async function readableApiErrorAsync(reason: unknown, fallback: string): Promise<string> {
  try {
    const { readableApiError } = await import('./errorMessages')
    return readableApiError(reason, fallback)
  } catch {
    if (reason instanceof TypeError && /failed to fetch|networkerror|load failed/i.test(reason.message)) return '网络连接中断，请检查网络后重试。'
    if (reason instanceof ApiError) return `${fallback}${reason.requestId ? ` 请求 ID：${reason.requestId}` : ''}`
    return reason instanceof Error ? reason.message : fallback
  }
}
