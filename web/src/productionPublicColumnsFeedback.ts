import { ApiError, RequestConnectionError, RequestTimeoutError } from './apiClient'
import { readableApiError } from './errorMessages'
import { errorRequestId } from './requestTrace'
import type { ProductionColumnsErrorPhase } from './productionPublicColumns'

export function productionColumnsErrorText(reason: unknown, phase: ProductionColumnsErrorPhase) {
  const fallback = phase === 'load' ? '暂时无法读取字段配置，请稍后重试。' : '字段配置未能保存，请稍后重试。'
  let reasonText: string
  if (reason instanceof RequestTimeoutError || reason instanceof RequestConnectionError) {
    if (phase === 'save') reasonText = '未收到保存结果，当前布局仍保留在此页面。请重试保存。'
    else if (reason instanceof RequestTimeoutError) reasonText = '读取字段配置超时，暂时沿用当前布局。请稍后重试。'
    else reasonText = '连接中断，暂时沿用当前布局。请点击「重新加载」。'
  } else if (reason instanceof ApiError && reason.status === 401) {
    reasonText = '登录已失效，请重新登录后重试。'
  } else {
    reasonText = readableApiError(reason, fallback).replace(/\s*请求 ID：\S+\s*$/i, '').trim()
  }
  const requestId = errorRequestId(reason)
  return `${reasonText}${requestId ? ` 请求 ID：${requestId}` : ''}`
}
