import { ApiError, RequestTimeoutError } from './apiClient'

function shouldReconcileWithRead(reason: unknown) {
  if (reason instanceof RequestTimeoutError) return true
  if (reason instanceof TypeError) return true
  return reason instanceof ApiError && [502, 503, 504].includes(reason.status)
}

export async function runMutationWithReadReconciliation<T>(
  mutate: () => Promise<unknown>,
  read: () => Promise<T>,
  committed: (result: T) => boolean,
): Promise<T> {
  try {
    return await mutate() as T
  } catch (reason) {
    if (!shouldReconcileWithRead(reason)) throw reason
    try {
      const result = await read()
      if (committed(result)) return result
    } catch {
      // Keep the original mutation error when the follow-up read also fails.
    }
    throw reason
  }
}
