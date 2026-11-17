import assert from 'node:assert/strict'
import test from 'node:test'
import { createDbPool } from './db.js'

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
