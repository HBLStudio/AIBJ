import assert from 'node:assert/strict'
import test from 'node:test'
import { createDbPool, getDbTimingSummary } from './db.js'
import { instrumentDbPool } from './db-timing.js'

test('database timing exposes bounded diagnostics without recording query secrets', async () => {
  const pool = createDbPool('postgresql://unused:secret@127.0.0.1:1/unused', 1)
  try {
    const module = await import('./db.js')
    const diagnostics = (module as Record<string, unknown>).getDbTimingSummary
    assert.equal(typeof diagnostics, 'function', 'created pools must expose safe timing diagnostics')
    await assert.rejects(pool.query("SELECT 'private-body'", ['private-token']))
    const result = (diagnostics as (pool: unknown) => unknown)(pool)
    assert.doesNotMatch(JSON.stringify(result), /secret|private-body|private-token|postgresql/)
    assert.match(JSON.stringify(result), /wait/)
  } finally { await pool.end() }
})

test('API connection budget reserves one multiplexed listener without increasing the total', async () => {
  const module = await import('./db.js')
  const create = (module as Record<string, unknown>).createApiDbPools
  assert.equal(typeof create, 'function', 'API must split its existing budget')
  for (const max of [1, 2, 3, 10]) {
    const pools = (create as (url: string, max: number) => { business: ReturnType<typeof createDbPool>; listener: ReturnType<typeof createDbPool> | null })('postgresql://unused@127.0.0.1:1/unused', max)
    try {
      assert.equal(pools.business.options.max! + (pools.listener?.options.max ?? 0), max)
      assert.ok(pools.business.options.max! >= 1)
      assert.equal(pools.listener?.options.max ?? 0, max === 1 ? 0 : 1)
    } finally { await pools.listener?.end(); await pools.business.end() }
  }
})

test('failed pool checkout records safe saturation counters with request context', async () => {
  const entries: Array<Record<string, unknown>> = []
  const pool = {
    totalCount: 9,
    idleCount: 0,
    waitingCount: 3,
    options: { max: 9 },
    connect: async () => { throw new Error('synthetic_connection_timeout') },
  }
  instrumentDbPool(pool as never, { slowMs: 0, onSlow: entry => entries.push(entry as unknown as Record<string, unknown>) })

  await assert.rejects(pool.connect(), /synthetic_connection_timeout/)

  const sample = getDbTimingSummary(pool as never)?.samples.at(-1)
  assert.equal(sample?.phase, 'wait')
  assert.equal(sample?.ok, false)
  assert.deepEqual(
    { total: sample?.poolTotal, idle: sample?.poolIdle, waiting: sample?.poolWaiting, max: sample?.poolMax },
    { total: 9, idle: 0, waiting: 3, max: 9 },
  )
  assert.equal(entries.length, 1)
  assert.doesNotMatch(JSON.stringify(entries), /synthetic_connection_timeout|postgres/)
})
