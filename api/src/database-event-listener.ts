import type { Pool, PoolClient, Notification } from 'pg'

// One physical connection can LISTEN to both channels. Returning it to the pool
// also supports the total-budget=1 case: ordinary queries may use that connection.
export async function listenForDatabaseChannels(
  pool: Pool,
  channels: Readonly<Record<string, (message: Notification) => void>>,
  onError: (error: Error) => void,
  retryMs = 2_000,
): Promise<() => Promise<void>> {
  const names = Object.keys(channels)
  if (names.some(name => !/^[a-z_]+$/.test(name))) throw new Error('Invalid database notification channel')
  let stopped = false
  let timer: NodeJS.Timeout | null = null
  let acquiring: Promise<void> | null = null
  const clients = new Map<PoolClient, Promise<void>>()
  const idleTimeout = pool.options.idleTimeoutMillis
  const previousOnConnect = pool.options.onConnect
  pool.options.idleTimeoutMillis = 0
  const report = (error: unknown) => onError(error instanceof Error ? error : new Error('Database listener failed'))
  const notification = (message: Notification) => {
    if (!stopped) channels[message.channel]?.(message)
  }
  const schedule = () => {
    if (stopped || timer) return
    timer = setTimeout(() => {
      timer = null
      void acquire().catch(report)
    }, retryMs)
    timer.unref()
  }
  const connected = (client: PoolClient) => {
    if (stopped) return Promise.resolve()
    const existing = clients.get(client)
    if (existing) return existing
    client.on('notification', notification)
    const ready = (async () => {
      for (const name of names) await client.query(`LISTEN ${name}`)
    })()
    clients.set(client, ready)
    // Pool "connect" listeners cannot return promises to pg-pool.
    void ready.catch(() => { /* acquire observes this failure before releasing */ })
    return ready
  }
  const removed = (client: PoolClient) => {
    client.off('notification', notification)
    clients.delete(client)
    schedule()
  }
  const poolError = (error: Error) => { report(error); schedule() }
  const acquire = () => {
    if (acquiring) return acquiring
    acquiring = (async () => {
      let client: PoolClient | null = null
      let failed = false
      try {
        client = await pool.connect()
        // Also works with an existing idle client and lightweight test pools.
        if (!stopped) connected(client)
        await clients.get(client)
      } catch (error) {
        failed = true
        schedule()
        throw error
      } finally {
        if (failed && client) {
          client.off('notification', notification)
          clients.delete(client)
        }
        client?.release(failed)
      }
    })().finally(() => { acquiring = null })
    return acquiring
  }
  // Native pg-pool awaits onConnect before handing a new client to any caller.
  // This prevents LISTEN from being queued inside a business BEGIN/ROLLBACK.
  pool.options.onConnect = async client => {
    try {
      await previousOnConnect?.(client)
      await connected(client as PoolClient)
    } catch (error) {
      client.off('notification', notification)
      clients.delete(client as PoolClient)
      schedule()
      throw error
    }
  }
  pool.on('remove', removed)
  pool.on('error', poolError)
  const stop = async () => {
    if (stopped) return
    stopped = true
    if (timer) clearTimeout(timer)
    timer = null
    pool.options.onConnect = previousOnConnect
    pool.off('remove', removed)
    // Finish pending connect/LISTEN before UNLISTEN and pool.end().
    try { await acquiring } catch { /* failure already reported by caller */ }
    await Promise.allSettled([...clients.values()])
    try {
      if (clients.size) {
        const client = await pool.connect()
        let failed = false
        try { for (const name of names) await client.query(`UNLISTEN ${name}`) }
        catch (error) { failed = true; throw error }
        finally { client.release(failed) }
      }
    } finally {
      for (const client of clients.keys()) client.off('notification', notification)
      clients.clear()
      pool.off('error', poolError)
      pool.options.idleTimeoutMillis = idleTimeout
    }
  }
  try { await acquire() } catch (error) { await stop(); throw error }
  return stop
}
