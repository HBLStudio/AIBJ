type AsyncHandler<T> = (value: T) => void | Promise<void>

type QueueErrorHandler<T> = (error: unknown, value: T) => void

export function createCoalescingEventQueue<T>(
  getKey: (value: T) => string,
  handler: AsyncHandler<T>,
  onError: QueueErrorHandler<T> = () => undefined,
) {
  const pending = new Map<string, T>()
  let stopped = false
  let running = false

  const pump = async () => {
    if (running || stopped) return
    running = true
    try {
      while (!stopped && pending.size) {
        const next = pending.entries().next().value as [string, T] | undefined
        if (!next) break
        pending.delete(next[0])
        try {
          await handler(next[1])
        } catch (error) {
          onError(error, next[1])
        }
      }
    } finally {
      running = false
      if (!stopped && pending.size) void pump()
    }
  }

  return {
    enqueue(value: T) {
      if (stopped) return
      pending.set(getKey(value), value)
      void pump()
    },
    stop() {
      stopped = true
      pending.clear()
    },
  }
}

type PendingTask<T> = {
  task: () => Promise<T>
  resolve: (value: T | PromiseLike<T>) => void
  reject: (reason?: unknown) => void
}

export function createAsyncTaskLimiter(limit: number) {
  if (!Number.isInteger(limit) || limit < 1) throw new Error('async_task_limit_invalid')
  const pending: Array<PendingTask<unknown>> = []
  let active = 0

  const drain = () => {
    while (active < limit && pending.length) {
      const next = pending.shift()!
      active += 1
      void Promise.resolve()
        .then(next.task)
        .then(next.resolve, next.reject)
        .finally(() => {
          active -= 1
          drain()
        })
    }
  }

  return {
    run<T>(task: () => Promise<T>) {
      return new Promise<T>((resolve, reject) => {
        pending.push({ task: task as () => Promise<unknown>, resolve: resolve as (value: unknown) => void, reject })
        drain()
      })
    },
  }
}
