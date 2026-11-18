// Feishu JSON requests need one absolute deadline through body consumption and parsing.
export async function fetchFeishuResponse<T>(
  input: Parameters<typeof fetch>[0], init: RequestInit, timeoutMs: number,
  consume: (response: Response) => Promise<T>,
): Promise<T> {
  const controller = new AbortController()
  const caller = init.signal
  const deadline = Date.now() + timeoutMs
  const timeoutError = new Error('external_request_timeout')
  let response: Response | undefined
  const fromCaller = () => controller.abort(caller?.reason)
  let rejectAbort: (error: unknown) => void = () => {}
  const aborted = new Promise<never>((_, reject) => { rejectAbort = reject })
  const onAbort = () => {
    rejectAbort(controller.signal.reason)
    response?.body?.cancel().catch(() => undefined)
  }
  controller.signal.addEventListener('abort', onAbort, { once: true })
  caller?.addEventListener('abort', fromCaller, { once: true })
  if (caller?.aborted) fromCaller()
  const timer = setTimeout(() => controller.abort(timeoutError), timeoutMs)
  try {
    return await Promise.race([aborted, (async () => {
      controller.signal.throwIfAborted()
      response = await fetch(input, { ...init, signal: controller.signal })
      controller.signal.throwIfAborted()
      const value = await consume(response)
      // Synchronous JSON parsing cannot be interrupted by a timer.
      if (Date.now() >= deadline) controller.abort(timeoutError)
      controller.signal.throwIfAborted()
      return value
    })()])
  } catch (error) {
    // Consumers may reject without reading the body (size/header validation,
    // parsing policy, etc.). Keep the original failure and stop the transport.
    controller.abort(error)
    throw error
  } finally {
    clearTimeout(timer)
    caller?.removeEventListener('abort', fromCaller)
    controller.signal.removeEventListener('abort', onAbort)
  }
}

export function retryAfterMilliseconds(value: string | null, now = Date.now()) {
  if (!value?.trim()) return 60_000
  const seconds = Number(value)
  const milliseconds = Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : Date.parse(value) - now
  return Number.isFinite(milliseconds) ? Math.max(1000, Math.ceil(milliseconds)) : 60_000
}

export class FeishuRequestError extends Error {
  readonly retryAfterMs?: number
  constructor(readonly status: number, readonly code: number | undefined, readonly platformMessage: string, retryAfter: string | null) {
    const limited = status === 429 || code === 99991400
    super(limited ? 'feishu_rate_limited' : platformMessage)
    this.name = 'FeishuRequestError'
    if (limited) this.retryAfterMs = retryAfterMilliseconds(retryAfter)
  }
}
