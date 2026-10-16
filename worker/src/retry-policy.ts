export const MAX_AUTO_RETRIES = 5
export const MAX_SUCCESS_NOTIFICATION_ATTEMPTS = 7

export function automaticRetryLimit(maxAttempts = MAX_AUTO_RETRIES + 1) {
  return Math.max(0, Math.trunc(maxAttempts) - 1)
}

/** attempts includes the initial execution; retryNumber counts automatic retries. */
export function retryNumberForAttempt(attempts: number) {
  return Math.max(0, Math.trunc(attempts) - 1)
}

export function shouldDeadLetter(attempts: number, permanent: boolean, maxAttempts: number) {
  return permanent || retryNumberForAttempt(attempts) >= automaticRetryLimit(maxAttempts)
}

export function shouldNotifyRetrySucceeded(attempts: number) {
  return attempts >= 2 && attempts <= MAX_SUCCESS_NOTIFICATION_ATTEMPTS
}
