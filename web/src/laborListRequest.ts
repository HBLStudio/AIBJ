import { ApiError } from './apiClient'

/** One current read; cancelled transports may still settle, so check identity too. */
export function createLaborListRequest<T>(handlers: {
  success: (data: T) => void
  denied: () => void
  failure: (reason: unknown) => void
}) {
  let active: AbortController | null = null
  const cancel = () => { active?.abort(); active = null }
  const denyAccess = (reason: unknown) => {
    if (!(reason instanceof ApiError) || (reason.status !== 401 && reason.status !== 403)) return false
    cancel()
    handlers.denied()
    handlers.failure(reason)
    return true
  }
  return {
    cancel, denyAccess,
    async load(read: (signal: AbortSignal) => Promise<T>, matches = () => true) {
      cancel()
      const current = new AbortController()
      active = current
      const isCurrent = () => active === current && !current.signal.aborted && matches()
      try {
        const data = await read(current.signal)
        if (isCurrent()) handlers.success(data)
      } catch (reason) {
        if (!isCurrent()) return
        if (!denyAccess(reason)) handlers.failure(reason)
      }
    },
  }
}
