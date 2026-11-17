import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { Pool, Query, type PoolClient } from 'pg'
import { createApiDbPools, createDbPool, getDbTimingSummary } from '../../shared/db.js'
import { instrumentDbPool } from '../../shared/db-timing.js'
import { createProductionCandidateLoader, productionCandidateVersion } from './production-list-candidates.js'
import { listenForWorkspaceEvents, subscribeQuoteEvents, publishQuoteUpdated } from './quote-events.js'
import { subscribePreRecognitionEvents, publishPreRecognitionUpdated } from './pre-recognition-events.js'
import { listenForDatabaseChannels } from './database-event-listener.js'

const url = process.env.TEST_DATABASE_URL
const isolated = process.env.AIBJ_PERFORMANCE_ISOLATED === '1' && url && /^\/aibj_perf_[a-z0-9_]+$/.test(new URL(url).pathname)
const options = { skip: !isolated, timeout: 20_000 }
const input = {
  fromSql: 'performance_candidates',
  expressions: { supplier: { expression: 'name', type: 'select' as const } },
  columnFilters: [], baseConditions: ['true'], baseValues: [],
}
async function until(predicate: () => boolean, message: string) {
  for (let i = 0; i < 200 && !predicate(); i++) await delay(10)
  assert.ok(predicate(), message)
}

test('isolated pg: native callback and Promise query/connect preserve release and errors; wait is separate', options, async () => {
  const pool = createDbPool(url!, 1)
  try {
    const held = await pool.connect()
    const pending = pool.query({ text: 'SELECT $1::text AS value', values: ['private-token'] })
    await delay(60)
    held.release()
    assert.equal((await pending).rows[0].value, 'private-token')
    await new Promise<void>((resolve, reject) => {
      const returned = pool.connect((error, client, release) => {
        if (error) return reject(error)
        assert.ok(client)
        assert.equal(typeof release, 'function')
        const queryReturn = client!.query('SELECT 7 AS value', (queryError, result) => {
          release!()
          if (queryError) return reject(queryError)
          assert.equal(result.rows[0].value, 7)
          resolve()
        })
        assert.equal(queryReturn, undefined)
      })
      assert.equal(returned, undefined)
    })
    await new Promise<void>((resolve, reject) => {
      pool.query('SELECT $1::int AS value', [8], (error, result) => {
        if (error) return reject(error)
        assert.equal(result.rows[0].value, 8)
        resolve()
      })
    })
    const client = await pool.connect()
    try {
      const query = new Query('SELECT 9 AS value')
      const done = new Promise<void>((resolve, reject) => { query.once('end', () => resolve()); query.once('error', reject) })
      assert.equal(client.query(query), query)
      await done
      assert.equal((await client.query('SELECT 10 AS value')).rows[0].value, 10)
      await new Promise<void>((resolve, reject) => {
        const queryWithCallback = new Query('SELECT 11 AS value', (error, result) => {
          if (error) return reject(error)
          assert.equal(result.rows[0].value, 11)
          resolve()
        })
        assert.equal(client.query(queryWithCallback), queryWithCallback, 'a callback Query object must retain its identity')
      })
    } finally { client.release() }
    await assert.rejects(pool.query('SELECT nonexistent_private_column'), { code: '42703' })
    const summary = getDbTimingSummary(pool)!
    assert.ok(summary.samples.some(sample => sample.phase === 'wait' && sample.durationMs >= 40))
    assert.ok(summary.samples.some(sample => sample.phase === 'execute' && sample.ok))
    assert.ok(summary.samples.some(sample => sample.phase === 'execute' && !sample.ok))
    assert.ok(summary.samples.filter(sample => sample.phase === 'execute').every(sample => sample.durationMs < 40))
    assert.doesNotMatch(JSON.stringify(summary), /private-token|nonexistent_private_column|postgresql|SELECT \$1/)
  } finally { await pool.end() }
})

test('isolated pg: bounded timing and rate limited safe slow logs tolerate logging failures', options, async () => {
  const logs: unknown[] = []
  const pool = instrumentDbPool(new Pool({ connectionString: url, max: 1 }), {
    slowMs: 0, onSlow: sample => { logs.push(sample); throw new Error('logger unavailable') },
  })
  try {
    for (let i = 0; i < 60; i++) assert.equal((await pool.query('SELECT 1 AS value')).rows[0].value, 1)
    const summary = getDbTimingSummary(pool)!
    assert.equal(summary.samples.length, 100)
    assert.equal(summary.count, 120)
    assert.equal(logs.length, 20)
    assert.equal(summary.droppedSlowLogs, 100)
    assert.doesNotMatch(JSON.stringify(logs), /connectionString|SELECT 1|values/)
  } finally { await pool.end() }
})

test('isolated pg: snapshot candidates invalidate for commits, active-xid commits and changes during a read', options, async () => {
  const pool = createDbPool(url!, 2)
  const writer = createDbPool(url!, 1)
  try {
    await pool.query('CREATE TABLE performance_candidates(name text)')
    await pool.query("INSERT INTO performance_candidates VALUES ('旧供应商')")
    const load = createProductionCandidateLoader()
    const auth = { unionId: 'on_first', roles: ['sales'], scope: 'formal', view: 'all' }
    assert.deepEqual((await load(pool, auth, input))[0].options, ['旧供应商'])
    let baseline = getDbTimingSummary(pool)!.count
    assert.deepEqual((await load(pool, auth, input))[0].options, ['旧供应商'])
    assert.equal(getDbTimingSummary(pool)!.count - baseline, 4, 'standalone helper hit: two version fences, no candidate read; route piggybacks the first')
    await writer.query('BEGIN')
    await writer.query("UPDATE performance_candidates SET name = '新供应商'")
    const inFlightVersion = await productionCandidateVersion(pool)
    assert.deepEqual((await load(pool, auth, input))[0].options, ['旧供应商'])
    await writer.query('COMMIT')
    assert.notEqual(await productionCandidateVersion(pool), inFlightVersion, 'committing an already assigned xid must invalidate')
    assert.deepEqual((await load(pool, auth, input))[0].options, ['新供应商'])
    const native = pool.query.bind(pool)
    let commitAfterSnapshot = true
    pool.query = (async (...args: Parameters<Pool['query']>) => {
      const result = await Reflect.apply(native, pool, args)
      if (commitAfterSnapshot && String(args[0]).includes('pg_current_snapshot')) {
        commitAfterSnapshot = false
        await writer.query("UPDATE performance_candidates SET name = '命中期间改派'")
      }
      return result
    }) as Pool['query']
    assert.deepEqual((await load(pool, auth, input))[0].options, ['命中期间改派'],
      'commit after the initial snapshot must not return the old cache hit')
    pool.query = native
    // Commit after reading candidates but before final version fence.
    const original = pool.query.bind(pool)
    let changeDuringRead = true
    pool.query = (async (...args: Parameters<Pool['query']>) => {
      const result = await Reflect.apply(original, pool, args)
      if (changeDuringRead && String(args[0]).includes('SELECT DISTINCT name')) {
        changeDuringRead = false
        await writer.query("UPDATE performance_candidates SET name = '读取期间改派'")
      }
      return result
    }) as Pool['query']
    assert.deepEqual((await load(pool, { ...auth, view: 'other' }, input))[0].options, ['读取期间改派'],
      'a commit detected by the final fence must refresh the response, not just avoid caching it')
    assert.deepEqual((await load(pool, { ...auth, view: 'other' }, input))[0].options, ['读取期间改派'])
    // Candidate data is cloned; consumer mutation cannot poison another request.
    const copy = await load(pool, auth, input)
    copy[0].options.push('不应保存')
    assert.deepEqual((await load(pool, auth, input))[0].options, ['读取期间改派'])
    baseline = getDbTimingSummary(pool)!.count
    await load(pool, { ...auth, scope: 'test' }, input)
    assert.ok(getDbTimingSummary(pool)!.count - baseline > 2)
  } finally { await writer.end(); await pool.end() }
})

test('isolated pg: budgets 1/2/10 deliver both channels, ordinary queries and reconnect without exceeding the total', options, async () => {
  for (const max of [1, 2, 10]) {
    const applicationName = `aibj_perf_budget_${max}`
    const connection = new URL(url!)
    connection.searchParams.set('application_name', applicationName)
    const pools = createApiDbPools(connection.toString(), max)
    const target = pools.listener ?? pools.business
    const got: string[] = []
    const unquote = subscribeQuoteEvents(() => got.push('quote'))
    const unpre = subscribePreRecognitionEvents(() => got.push('pre'))
    let errors = 0
    const stop = await listenForWorkspaceEvents(target, () => { errors++ })
    try {
      await pools.business.query('SELECT 1')
      await publishQuoteUpdated(pools.business, { localId: 'local', recordId: '', tableId: '', action: 'updated' })
      await publishPreRecognitionUpdated(pools.business, { jobId: 'job', clientProductId: 'product', salespersonUnionId: 'on_user', status: 'completed' })
      await until(() => got.length === 2, 'both channels must notify')
      assert.ok(pools.business.totalCount + (pools.listener?.totalCount ?? 0) <= max)
      const held: PoolClient[] = []
      try {
        for (let i = 0; i < pools.business.options.max!; i++) held.push(await pools.business.connect())
        const physical = await held[0].query('SELECT count(*)::int AS count FROM pg_stat_activity WHERE application_name = $1', [applicationName])
        assert.equal(physical.rows[0].count, max, 'all business slots plus the multiplexed listener must fit the actual server budget')
      } finally { for (const client of held) client.release() }
      // Destroy the listener connection through its owner, without a probe connection.
      const doomed = await target.connect()
      doomed.release(true)
      await until(() => target.totalCount === 1 && target.idleCount === 1, 'listener must reconnect after connection removal')
      got.length = 0
      await publishQuoteUpdated(pools.business, { localId: 'local', recordId: '', tableId: '', action: 'updated' })
      await until(() => got.includes('quote'), 'channel must be restored after reconnect')
      assert.ok(pools.business.totalCount + (pools.listener?.totalCount ?? 0) <= max)
      assert.equal(errors, 0)
    } finally {
      await stop()
      unquote(); unpre()
      await pools.listener?.end()
      await pools.business.end()
    }
  }
})

test('isolated pg: listener reconnect after backend failure and stop drains pending initialization', options, async () => {
  const pool = createDbPool(url!, 1)
  const killer = createDbPool(url!, 1)
  let notifications = 0
  let errors = 0
  const stop = await listenForDatabaseChannels(pool, { performance_test: () => { notifications++ } }, () => { errors++ }, 20)
  try {
    const pid = (await pool.query('SELECT pg_backend_pid() AS pid')).rows[0].pid
    await killer.query('SELECT pg_terminate_backend($1)', [pid])
    await until(() => errors > 0 && pool.totalCount === 1 && pool.idleCount === 1, 'backend failure must reconnect')
    await killer.query("SELECT pg_notify('performance_test', 'ready')")
    await until(() => notifications === 1, 'reconnected listener must receive events')
    await stop()
    await stop()
    assert.equal(pool.listenerCount('connect'), 0)
    assert.equal(pool.listenerCount('remove'), 0)
  } finally { await stop(); await killer.end(); await pool.end() }
})
