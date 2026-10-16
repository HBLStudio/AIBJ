export function startJobLeaseHeartbeat(
  leaseMs: number,
  renew: () => Promise<boolean>,
  onError: (error: unknown) => void,
  onLost: () => void,
) {
  const delay = Math.max(1_000, Math.floor(leaseMs / 3))
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const stop = () => { stopped = true; if (timer) clearTimeout(timer) }
  const schedule = () => {
    if (stopped) return
    timer = setTimeout(() => {
      void renew().then((owned) => {
        if (!owned && !stopped) { stop(); onLost() }
      }).catch((error: unknown) => { if (!stopped) onError(error) }).finally(schedule)
    }, delay)
    timer.unref?.()
  }
  schedule()
  return stop
}
