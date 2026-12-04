import { ApiError, RequestTimeoutError, requestResilientJsonRead } from './apiClient'
import { readableApiError } from './errorMessages'

export const CONTRACT_LIST_ENDPOINT = '/api/supplier-contracts'

export function requestContractList<T>(url: string, signal: AbortSignal) {
  return requestResilientJsonRead<T>(url, signal, timing => {
    const unsuccessfulResponse = timing.status !== null && timing.status >= 400
    const slow = timing.waitMs + (timing.receiveMs ?? 0) >= 5_000
    if (timing.outcome !== 'received' || timing.attempt > 1 || slow || unsuccessfulResponse) {
      console.info('合同列表加载计时', timing)
    }
  })
}

export function isContractListAccessDenied(error: unknown) {
  return error instanceof ApiError && (error.status === 401 || error.status === 403)
}

export function contractListErrorMessage(error: unknown, fallback: string) {
  if (error instanceof RequestTimeoutError) {
    const request = error.requestId ? ` 请求 ID：${error.requestId}` : ''
    return `合同列表加载超时，请重试。${request}`
  }
  return readableApiError(error, fallback)
}
