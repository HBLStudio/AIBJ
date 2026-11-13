const responseAttempts = new WeakMap<Response, string>()

function requestIdValue(value: unknown) {
  // Keep safe historical response IDs while rejecting control text, markup and unbounded values.
  return typeof value === 'string' && /^[a-z0-9][a-z0-9._:-]{0,127}$/i.test(value) ? value : null
}

export function localRequestTrace(input: RequestInfo | URL, init: RequestInit) {
  const origin = typeof location === 'undefined' ? 'http://localhost' : location.origin
  const address = new URL(input instanceof Request ? input.url : String(input), origin)
  if (address.origin !== origin || !address.pathname.startsWith('/api/')) return null
  const id = crypto.randomUUID()
  const headers = new Headers(init.headers ?? (input instanceof Request ? input.headers : undefined))
  headers.set('x-aibj-request-id', id)
  return { id, headers }
}

export function rememberResponseAttempt(response: Response, id: string | undefined) {
  if (id) responseAttempts.set(response, id)
}

export function responseRequestId(response: Response, payloadId?: unknown) {
  return requestIdValue(payloadId) || requestIdValue(response.headers.get('x-request-id')) || responseAttempts.get(response) || null
}

export function errorRequestId(reason: unknown) {
  if (reason && typeof reason === 'object' && 'requestId' in reason) return requestIdValue(reason.requestId)
  const message = reason instanceof Error ? reason.message : String(reason)
  return requestIdValue(message.match(/请求 ID：(\S+)\s*$/i)?.[1])
}
