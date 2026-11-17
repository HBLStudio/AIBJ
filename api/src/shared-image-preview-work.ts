type Result<T> = { value: T | null; joined: boolean }
type Reservation = { bytes: number; released: boolean }
type Waiter<T> = {
  resolve: (result: Result<T>) => void
  reservation: Reservation
  owner: boolean
  joined: boolean
  signal?: AbortSignal
  abort: () => void
}
type SharedTask<T> = {
  key: string
  controller: AbortController
  source: Reservation
  waiters: Set<Waiter<T>>
}

/** Accounts for each caller's original, including the task-owned source after
 * its caller disconnects. Waiters are removable; none attach to a shared promise. */
export function createSharedImagePreviewWork<T>({ referenceLimit = 34, byteLimit = 64 * 1024 * 1024 } = {}) {
  const tasks = new Map<string, SharedTask<T>>()
  let references = 0
  let retainedBytes = 0
  const release = (reservation: Reservation) => {
    if (reservation.released) return
    reservation.released = true
    references--
    retainedBytes -= reservation.bytes
  }
  const finishWaiter = (entry: SharedTask<T>, waiter: Waiter<T>, value: T | null) => {
    if (!entry.waiters.delete(waiter)) return
    waiter.signal?.removeEventListener('abort', waiter.abort)
    if (!waiter.owner) release(waiter.reservation)
    waiter.resolve({ value, joined: waiter.joined })
  }
  // This scope receives no caller's task factory or original buffer. Removing
  // the waiter therefore also removes the shared task's route back to that caller.
  const waitFor = (entry: SharedTask<T>, reservation: Reservation, owner: boolean, signal?: AbortSignal) =>
    new Promise<Result<T>>(resolve => {
      const waiter: Waiter<T> = {
        resolve, reservation, owner, joined: !owner, signal,
        abort: () => {
          finishWaiter(entry, waiter, null)
          if (!entry.waiters.size) entry.controller.abort()
        },
      }
      entry.waiters.add(waiter)
      signal?.addEventListener('abort', waiter.abort, { once: true })
      if (signal?.aborted) waiter.abort()
    })
  const settle = (entry: SharedTask<T>, value: T | null) => {
    tasks.delete(entry.key)
    for (const waiter of entry.waiters) finishWaiter(entry, waiter, value)
    release(entry.source)
  }
  return {
    snapshot: () => ({
      references, retainedBytes, tasks: tasks.size,
      waiters: Array.from(tasks.values()).reduce((count, entry) => count + entry.waiters.size, 0),
    }),
    run(key: string | (() => string), bytes: number, task: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<Result<T>> {
      if (signal?.aborted || !Number.isFinite(bytes) || bytes < 0
        || references >= referenceLimit || retainedBytes + bytes > byteLimit) return Promise.resolve({ value: null, joined: false })
      // Reject excess callers before hashing their original to find shared work.
      const resolvedKey = typeof key === 'function' ? key() : key
      const existing = tasks.get(resolvedKey)
      if (existing?.controller.signal.aborted) return Promise.resolve({ value: null, joined: false })
      const reservation = { bytes, released: false }
      references++
      retainedBytes += bytes
      if (existing) return waitFor(existing, reservation, false, signal)
      const entry: SharedTask<T> = { key: resolvedKey, controller: new AbortController(), source: reservation, waiters: new Set() }
      tasks.set(resolvedKey, entry)
      const pending = waitFor(entry, reservation, true, signal)
      // Only this one task continuation retains the owner's original. Its
      // reservation remains charged until IO/native conversion actually ends.
      void Promise.resolve().then(() => entry.controller.signal.aborted ? null : task(entry.controller.signal)).then(
        value => settle(entry, value), () => settle(entry, null),
      )
      return pending
    },
  }
}
