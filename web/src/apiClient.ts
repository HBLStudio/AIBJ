import { isProtectedBusinessRequest, sessionRecovery } from './sessionRecovery'
import { localRequestTrace, rememberResponseAttempt, responseRequestId } from './requestTrace'

export class ApiError extends Error {
  readonly status: number
  readonly code: string | null
  readonly requestId: string | null
  readonly details: string | null

  constructor(message: string, status: number, code: string | null, requestId: string | null, details: string | null = null, readonly field: string | null = null) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.requestId = requestId
    this.details = details
  }
}

export class RequestTimeoutError extends Error {
  readonly requestId: string | null

  constructor(requestId: string | null = null) {
    super('等待服务响应超时，结果尚未确认，请保留未保存内容后重试。')
    this.name = 'RequestTimeoutError'
    this.requestId = requestId
  }
}

export class RequestConnectionError extends Error {
  constructor(readonly requestId: string) {
    super('未能连接服务，请保留未保存内容后重试。')
    this.name = 'RequestConnectionError'
  }
}

export class ResponseBodyTooLargeError extends Error {
  readonly maxBytes: number
  readonly requestId: string | null

  constructor(maxBytes: number, requestId: string | null = null) {
    super(`响应内容超过 ${(maxBytes / 1024 / 1024).toFixed(0)}MB 上限。`)
    this.name = 'ResponseBodyTooLargeError'
    this.maxBytes = maxBytes
    this.requestId = requestId
  }
}

export class ResponseBodyTimeoutError extends RequestTimeoutError {
  constructor(requestId: string | null = null) {
    super(requestId)
    this.name = 'ResponseBodyTimeoutError'
  }
}

export const MAX_API_RESPONSE_BYTES = 8 * 1024 * 1024
export const MAX_API_BLOB_BYTES = 128 * 1024 * 1024
export const JSON_REQUEST_TIMEOUT_MS = 15_000
export const MULTIPART_REQUEST_TIMEOUT_MS = 60_000
export const PRODUCTION_MEDIA_REQUEST_TIMEOUT_MS = 10 * 60_000
const RESPONSE_BODY_TIMEOUT_MS = 15_000
export const BLOB_REQUEST_TIMEOUT_MS = 300_000

export function requestTimeoutMs(init: RequestInit = {}, input?: RequestInfo | URL) {
  if (init.body instanceof FormData && (init.body.has('sampleImages') || init.body.has('moldImages'))) return PRODUCTION_MEDIA_REQUEST_TIMEOUT_MS
  const address = typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url
  if (address && /\/api\/production-workspace\/[^/?#]+\/generate-sku(?:[?#]|$)/.test(address)) return 120_000
  if (init.body instanceof FormData && address && /(?:^|\/)api\/production-workspace\/[^/?#]+(?:[?#]|$)/.test(address)) return 10 * 60_000
  return init.body instanceof FormData ? MULTIPART_REQUEST_TIMEOUT_MS : JSON_REQUEST_TIMEOUT_MS
}

type ErrorPayload = { error?: unknown; requestId?: unknown; details?: unknown; field?: unknown }

function declaredContentLength(response: Response) {
  const value = response.headers.get('content-length')?.trim()
  if (!value || !/^\d+$/.test(value)) return null
  const size = Number(value)
  return Number.isSafeInteger(size) ? size : null
}

export async function readResponseBytesWithLimit(response: Response, maxBytes: number, timeoutMs = RESPONSE_BODY_TIMEOUT_MS, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const contentLength = declaredContentLength(response)
  if (contentLength !== null && contentLength > maxBytes) throw new ResponseBodyTooLargeError(maxBytes)
  if (!response.body) return new Uint8Array()

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let totalBytes = 0
  let timedOut = false
  const cancel = () => { void reader.cancel().catch(() => {}) }
  signal?.addEventListener('abort', cancel, { once: true })
  const timer = globalThis.setTimeout(() => {
    timedOut = true
    cancel()
  }, timeoutMs)
  try {
    while (true) {
      const { done, value } = await reader.read()
      signal?.throwIfAborted()
      if (timedOut) throw new ResponseBodyTimeoutError()
      if (done) break
      totalBytes += value.byteLength
      if (totalBytes > maxBytes) {
        cancel()
        throw new ResponseBodyTooLargeError(maxBytes)
      }
      chunks.push(value)
    }
  } catch (error) {
    signal?.throwIfAborted()
    if (timedOut) throw new ResponseBodyTimeoutError()
    throw error
  } finally {
    globalThis.clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
  }

  const bytes = new Uint8Array(totalBytes)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

export async function readResponseBlobWithLimit(response: Response, maxBytes: number, timeoutMs = RESPONSE_BODY_TIMEOUT_MS) {
  const bytes = await readResponseBytesWithLimit(response, maxBytes, timeoutMs)
  return new Blob([bytes], { type: response.headers.get('content-type') ?? '' })
}

function canRetryAfterTransportFailure(init: RequestInit) {
  const method = (init.method ?? 'GET').toString().toUpperCase()
  return method === 'GET' || method === 'HEAD' || method === 'OPTIONS'
}

function canRetryIdempotentWrite(init: RequestInit) {
  const method = (init.method ?? 'GET').toString().toUpperCase()
  return (method === 'POST' || method === 'PUT') && new Headers(init.headers).has('Idempotency-Key')
}

function canRetryIdempotentResponse(status: number) {
  return (status >= 200 && status < 300) || [502, 503, 504].includes(status)
}

// A multipart body may have been consumed when fetch fails. Rebuild it before
// replaying an idempotent write so file parts (including DXF files) are sent again.
function cloneRequestInitForRetry(init: RequestInit): RequestInit {
  if (!(init.body instanceof FormData)) return init
  const body = new FormData()
  init.body.forEach((value, key) => {
    if (typeof value === 'string') {
      body.append(key, value)
    } else {
      body.append(key, value, value.name)
    }
  })
  return { ...init, body }
}

async function waitForDrainRetry(response: Response, signal?: AbortSignal) {
  const raw = response.headers.get('retry-after')?.trim()
  const seconds = raw && /^\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : 1
  const delayMs = Math.min(5_000, Math.max(100, Math.round(seconds * 1_000)))
  await new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason)
      return
    }
    const timer = globalThis.setTimeout(resolve, delayMs)
    signal?.addEventListener('abort', () => {
      globalThis.clearTimeout(timer)
      reject(signal.reason)
    }, { once: true })
  })
}

async function waitForTransportRetry(attempt: number, signal?: AbortSignal) {
  const delayMs = Math.min(1_000, 100 * (2 ** Math.max(0, attempt)))
  await new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason)
      return
    }
    const timer = globalThis.setTimeout(resolve, delayMs)
    signal?.addEventListener('abort', () => {
      globalThis.clearTimeout(timer)
      reject(signal.reason)
    }, { once: true })
  })
}

export type JsonReadTiming = {
  requestId: string | null
  attempt: number
  waitMs: number
  receiveMs: number | null
  status: number | null
  outcome: 'wait-timeout' | 'receive-timeout' | 'received' | 'interrupted'
}

type ResilientJsonRead = (timing: JsonReadTiming) => void

export function requestJson<T>(input: RequestInfo | URL, init: RequestInit = {}): Promise<T> {
  return requestJsonAttempt<T>(input, init, false)
}

export function requestResilientJsonRead<T>(input: string, signal: AbortSignal, onTiming: ResilientJsonRead): Promise<T> {
  return requestJsonAttempt<T>(input, { signal }, false, 0, 0, onTiming)
}

async function requestJsonAttempt<T>(input: RequestInfo | URL, init: RequestInit, allowIdempotentWriteRetry: boolean, drainRetries = 0, transportRetries = 0, onTiming?: ResilientJsonRead): Promise<T> {
  const sessionGeneration = sessionRecovery.generation()
  const signal = init.signal ?? undefined
  const attempt = drainRetries + transportRetries + 1
  const canRetryTransport = onTiming ? attempt === 1 && !signal?.aborted : transportRetries < 2
  const canRetryDrain = onTiming ? attempt === 1 && !signal?.aborted : drainRetries < 2
  const retryTransport = async () => {
    await waitForTransportRetry(transportRetries, signal)
    return requestJsonAttempt<T>(input, cloneRequestInitForRetry(init), allowIdempotentWriteRetry, drainRetries, transportRetries + 1, onTiming)
  }
  const startedAt = onTiming ? performance.now() : 0
  const elapsed = (start: number) => Math.round(performance.now() - start)
  let response: Response
  try {
    response = await fetchWithTimeout(input, init, requestTimeoutMs(init, input))
  } catch (error) {
    if (error instanceof RequestTimeoutError) {
      if (!signal?.aborted) onTiming?.({ requestId: error.requestId, attempt, waitMs: elapsed(startedAt), receiveMs: null, status: null, outcome: 'wait-timeout' })
      if (onTiming && canRetryTransport && !signal?.aborted) return retryTransport()
      throw error
    }
    if (error instanceof ApiError) throw error
    if (!signal?.aborted) onTiming?.({ requestId: error instanceof RequestConnectionError ? error.requestId : null, attempt, waitMs: elapsed(startedAt), receiveMs: null, status: null, outcome: 'interrupted' })
    const safeRead = canRetryAfterTransportFailure(init)
    const idempotentWrite = allowIdempotentWriteRetry && canRetryIdempotentWrite(init)
    if ((safeRead || idempotentWrite) && !signal?.aborted && canRetryTransport) return retryTransport()
    throw error
  }
  const requestId = responseRequestId(response)
  const receivedAt = onTiming ? performance.now() : 0
  const reportBody = (outcome: JsonReadTiming['outcome']) => {
    if (!signal?.aborted) onTiming?.({ requestId, attempt, waitMs: Math.round(receivedAt - startedAt), receiveMs: elapsed(receivedAt), status: response.status, outcome })
  }
  if (response.status === 204) return undefined as T
  let payload: (T & ErrorPayload) | null = null
  let responseBytes: Uint8Array
  try {
    responseBytes = await readResponseBytesWithLimit(response, MAX_API_RESPONSE_BYTES, RESPONSE_BODY_TIMEOUT_MS, onTiming ? signal : undefined)
    reportBody('received')
  } catch (error) {
    reportBody(error instanceof ResponseBodyTimeoutError ? 'receive-timeout' : 'interrupted')
    if (error instanceof ResponseBodyTimeoutError) {
      const retryable = (canRetryAfterTransportFailure(init) && [502, 503, 504].includes(response.status))
        || (onTiming && response.ok)
        || (allowIdempotentWriteRetry && canRetryIdempotentWrite(init) && canRetryIdempotentResponse(response.status))
      if (retryable && canRetryTransport && (!onTiming || !signal?.aborted)) return retryTransport()
      if (onTiming && (response.status === 401 || response.status === 403)) throw new ApiError(`请求失败（${response.status}）`, response.status, null, requestId)
      throw new ResponseBodyTimeoutError(requestId)
    }
    if (error instanceof ResponseBodyTooLargeError) throw new ResponseBodyTooLargeError(error.maxBytes, requestId)
    if (error instanceof RequestTimeoutError) throw error
    if (!response.ok) {
      const retryable = canRetryAfterTransportFailure(init) || (allowIdempotentWriteRetry && canRetryIdempotentWrite(init))
      if (retryable && [502, 503, 504].includes(response.status) && canRetryTransport) return retryTransport()
      throw new ApiError(`请求失败（${response.status}）`, response.status, null, requestId)
    }
    if (onTiming && error instanceof TypeError && canRetryTransport && !signal?.aborted) return retryTransport()
    if (requestId && error instanceof TypeError) throw new RequestConnectionError(requestId)
    throw error
  }
  try {
    payload = JSON.parse(new TextDecoder().decode(responseBytes)) as T & ErrorPayload
  } catch {
    if (!response.ok) {
      const retryable = canRetryAfterTransportFailure(init) || (allowIdempotentWriteRetry && canRetryIdempotentWrite(init))
      if (retryable && [502, 503, 504].includes(response.status) && canRetryTransport) return retryTransport()
      throw new ApiError(`请求失败（${response.status}）`, response.status, null, requestId)
    }
  }
  if (!response.ok) {
    if (response.status === 401 && isProtectedBusinessRequest(input) && typeof payload?.requestId === 'string') {
      sessionRecovery.expire(sessionGeneration, responseRequestId(response, payload.requestId), true)
    }
    const code = typeof payload?.error === 'string' ? payload.error : null
    // The API emits server_draining from onRequest, before any business handler runs.
    if (response.status === 503 && code === 'server_draining' && canRetryDrain) {
      await waitForDrainRetry(response, signal)
      return requestJsonAttempt<T>(input, cloneRequestInitForRetry(init), allowIdempotentWriteRetry, drainRetries + 1, transportRetries, onTiming)
    }
    // A proxy reload can briefly surface a gateway error before the new backend is reachable.
    // Only replay safe reads; never replay writes after an ambiguous proxy response.
    const retryable = canRetryAfterTransportFailure(init) || (allowIdempotentWriteRetry && canRetryIdempotentWrite(init))
    if (retryable && code !== 'server_draining' && [502, 503, 504].includes(response.status) && canRetryTransport) return retryTransport()
    throw new ApiError(code || `请求失败（${response.status}）`, response.status, code, responseRequestId(response, payload?.requestId), typeof payload?.details === 'string' ? payload.details : null, typeof payload?.field === 'string' ? payload.field : null)
  }
  if (payload === null) {
    if (allowIdempotentWriteRetry && canRetryIdempotentWrite(init) && canRetryIdempotentResponse(response.status) && canRetryTransport) return retryTransport()
    throw new ApiError('invalid_api_response', response.status, 'invalid_api_response', requestId)
  }
  return payload as T
}

export function requestJsonWithIdempotency<T>(input: RequestInfo | URL, init: RequestInit = {}) {
  return requestJsonAttempt<T>(input, init, true)
}

export function parseContentDispositionFileName(header: string | null) {
  if (!header) return null
  const utf8 = /filename\*=(?:UTF-8''|utf-8'')([^;]+)/i.exec(header)
  if (utf8?.[1]) {
    try {
      return decodeURIComponent(utf8[1].replace(/^["']|["']$/g, '').trim())
    } catch {
      return utf8[1].trim()
    }
  }
  const quoted = /filename="([^"]+)"/i.exec(header)
  if (quoted?.[1]) return quoted[1]
  const plain = /filename=([^;]+)/i.exec(header)
  return plain?.[1]?.trim().replace(/^["']|["']$/g, '') ?? null
}

export async function requestBlob(input: RequestInfo | URL, init: RequestInit = {}, timeoutMs = BLOB_REQUEST_TIMEOUT_MS): Promise<{ blob: Blob; fileName: string | null; contentType: string | null }> {
  const sessionGeneration = sessionRecovery.generation()
  const response = await fetchWithTimeout(input, init, timeoutMs)
  const requestId = responseRequestId(response)
  if (!response.ok) {
    let payload: ErrorPayload | null = null
    try {
      const responseBytes = await readResponseBytesWithLimit(response, MAX_API_RESPONSE_BYTES, timeoutMs)
      payload = JSON.parse(new TextDecoder().decode(responseBytes)) as ErrorPayload
    } catch (error) {
      if (error instanceof ResponseBodyTimeoutError) throw new ResponseBodyTimeoutError(requestId)
      if (error instanceof ResponseBodyTooLargeError) throw new ResponseBodyTooLargeError(error.maxBytes, requestId)
      if (error instanceof RequestTimeoutError) throw error
      if (requestId && error instanceof TypeError) throw new RequestConnectionError(requestId)
    }
    const code = typeof payload?.error === 'string' ? payload.error : null
    if (response.status === 401 && isProtectedBusinessRequest(input) && typeof payload?.requestId === 'string') {
      sessionRecovery.expire(sessionGeneration, responseRequestId(response, payload.requestId), true)
    }
    throw new ApiError(code || `请求失败（${response.status}）`, response.status, code, responseRequestId(response, payload?.requestId), typeof payload?.details === 'string' ? payload.details : null)
  }
  try {
    const blob = await readResponseBlobWithLimit(response, MAX_API_BLOB_BYTES, timeoutMs)
    return {
      blob,
      fileName: parseContentDispositionFileName(response.headers.get('content-disposition')),
      contentType: response.headers.get('content-type'),
    }
  } catch (error) {
    if (error instanceof ResponseBodyTimeoutError) throw new ResponseBodyTimeoutError(requestId)
    if (error instanceof ResponseBodyTooLargeError) throw new ResponseBodyTooLargeError(error.maxBytes, requestId)
    if (requestId && error instanceof TypeError) throw new RequestConnectionError(requestId)
    throw error
  }
}

export async function fetchWithTimeout(input: RequestInfo | URL, init: RequestInit = {}, timeoutMs = 15_000): Promise<Response> {
  const protectedRequest = isProtectedBusinessRequest(input)
  const expired = sessionRecovery.getSnapshot()
  if (protectedRequest && expired) throw new ApiError('unauthenticated', 401, 'unauthenticated', expired.requestId)
  const generation = sessionRecovery.generation()
  const trace = localRequestTrace(input, init)
  const requestId = trace?.id ?? null
  const controller = new AbortController()
  const externalSignal = init.signal
  let timedOut = false
  const abortFromCaller = () => controller.abort(externalSignal?.reason)
  if (externalSignal?.aborted) abortFromCaller()
  else externalSignal?.addEventListener('abort', abortFromCaller, { once: true })
  const timer = timeoutMs > 0 ? globalThis.setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs) : undefined
  try {
    const response = await fetch(input, { ...init, ...(trace ? { headers: trace.headers } : {}), signal: controller.signal })
    rememberResponseAttempt(response, trace?.id)
    if (protectedRequest && response.status === 401) sessionRecovery.expire(generation, responseRequestId(response))
    return response
  } catch (reason) {
    if (timedOut) throw new RequestTimeoutError(requestId)
    if (requestId && !externalSignal?.aborted && reason instanceof TypeError) throw new RequestConnectionError(requestId)
    throw reason
  } finally {
    globalThis.clearTimeout(timer)
    externalSignal?.removeEventListener('abort', abortFromCaller)
  }
}
