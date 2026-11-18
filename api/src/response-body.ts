export class ResponseBodyTooLargeError extends Error {
  constructor(maxBytes: number) {
    super(`response_body_too_large:${maxBytes}`)
    this.name = 'ResponseBodyTooLargeError'
  }
}

function declaredContentLength(response: Response) {
  const value = response.headers.get('content-length')
  if (!value || !/^\d+$/.test(value)) return null
  const bytes = Number(value)
  return Number.isSafeInteger(bytes) ? bytes : null
}

export async function readResponseBufferWithLimit(response: Response, maxBytes: number) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw new RangeError('response_body_limit_invalid')
  const declaredBytes = declaredContentLength(response)
  if (declaredBytes !== null && declaredBytes > maxBytes) {
    // Rejecting before getReader must still release the underlying transport.
    await response.body?.cancel().catch(() => undefined)
    throw new ResponseBodyTooLargeError(maxBytes)
  }
  const reader = response.body?.getReader()
  if (!reader) return Buffer.alloc(0)
  const chunks: Uint8Array[] = []
  let totalBytes = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      totalBytes += value.byteLength
      if (totalBytes > maxBytes) {
        try {
          await reader.cancel()
        } catch {
          // The response has already been bounded; cancellation failure is not actionable.
        }
        throw new ResponseBodyTooLargeError(maxBytes)
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks, totalBytes)
}
