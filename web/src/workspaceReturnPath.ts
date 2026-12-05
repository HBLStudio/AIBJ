import { isSafeSameOriginPath } from '../../shared/safe-url'
import { ApiError } from './apiClient'

export const DETAIL_UNAVAILABLE_MESSAGE = '无法查看该记录，已返回列表'

export function workspaceListReturnPath(state: unknown, fallback: string): string {
  const returnTo = (state as { returnTo?: unknown } | null)?.returnTo
  if (isSafeSameOriginPath(returnTo)) return returnTo
  return fallback
}

export function isDetailUnavailableError(reason: unknown) {
  return reason instanceof ApiError && (reason.status === 404 || reason.status === 403)
}
