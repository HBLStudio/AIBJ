type Waiting = { bytes: number; start: () => void; cancel: () => void }

/** CPU slots and retained source buffers share one process-wide budget. */
export function createImagePreviewWork({ activeLimit = 2, queueLimit = 32, byteLimit = 64 * 1024 * 1024 } = {}) {
  let active = 0
  let retainedBytes = 0
  const waiting: Waiting[] = []
  return {
    snapshot: () => ({ active, queued: waiting.length, retainedBytes }),
    run<T>(bytes: number, task: () => Promise<T>, fallback: T, signal?: AbortSignal): Promise<T> {
      if (signal?.aborted || !Number.isFinite(bytes) || bytes < 0
        || retainedBytes + bytes > byteLimit || (active >= activeLimit && waiting.length >= queueLimit)) return Promise.resolve(fallback)
      retainedBytes += bytes
      return new Promise<T>((resolve, reject) => {
        const start = () => {
          signal?.removeEventListener('abort', entry.cancel)
          active++
          const finish = () => {
            retainedBytes -= bytes
            active--
            waiting.shift()?.start()
          }
          Promise.resolve().then(() => signal?.aborted ? fallback : task()).then(
            value => { finish(); resolve(value) },
            error => { finish(); reject(error) },
          )
        }
        const entry: Waiting = {
          bytes, start,
          cancel: () => {
            const index = waiting.indexOf(entry)
            if (index < 0) return
            waiting.splice(index, 1)
            retainedBytes -= bytes
            signal?.removeEventListener('abort', entry.cancel)
            resolve(fallback)
          },
        }
        if (active < activeLimit) start()
        else {
          waiting.push(entry)
          signal?.addEventListener('abort', entry.cancel, { once: true })
          if (signal?.aborted) entry.cancel()
        }
      })
    },
  }
}
