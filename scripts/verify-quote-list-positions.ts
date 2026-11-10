import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { Client, Pool } from 'pg'
import { buildApp } from '../api/src/app.js'
import { loadConfig } from '../shared/config.js'

const connectionString = process.env.TEST_DATABASE_URL
if (!connectionString) throw new Error('TEST_DATABASE_URL is required')
const url = new URL(connectionString)
if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !/test/i.test(url.pathname)) {
  throw new Error('TEST_DATABASE_URL must identify a local disposable test database')
}

const schema = `aibj_quote_order_${randomUUID().replaceAll('-', '')}`
const migrations = new URL('../db/migrations/', import.meta.url)
const files = (await readdir(migrations)).filter((file) => file.endsWith('.sql')).sort()
const setup = new Client({ connectionString })
const pool = new Pool({ connectionString, application_name: schema, options: `-c search_path=${schema}`, statement_timeout: 10_000 })
const userId = randomUUID()
const unionId = `on_${userId}`
const sessionId = randomUUID()

async function migrate(file: string) {
  await setup.query('BEGIN')
  try {
    await setup.query(await readFile(new URL(file, migrations), 'utf8'))
    await setup.query('COMMIT')
  } catch (error) {
    await setup.query('ROLLBACK')
    throw error
  }
}

async function positions() {
  return (await pool.query<{ id: string; position: number }>(
    'SELECT quote_id AS id, position::integer FROM quote_list_positions ORDER BY position',
  )).rows
}

async function businessRows(ids: string[]) {
  return (await pool.query(`SELECT q.id, q.created_at, q.updated_at, q.version, q.payload, b.business_id
    FROM quotes q JOIN business_record_ids b ON b.record_id = q.id AND b.module = 'quotation'
    WHERE q.id = ANY($1::uuid[]) ORDER BY q.id`, [ids])).rows
}

async function waitForBlockedQuery(blockerPid: number) {
  const deadline = Date.now() + 3_000
  while (Date.now() < deadline) {
    const result = await setup.query(`SELECT 1 FROM pg_stat_activity WHERE application_name = $1
      AND $2 = ANY(pg_blocking_pids(pid))`, [schema, blockerPid])
    if (result.rowCount) return
    await delay(15)
  }
  assert.fail('Expected another transaction to wait for the held lock')
}

let created = false
await setup.connect()
try {
  await setup.query(`CREATE SCHEMA ${schema}`)
  created = true
  // The disposable database is fresh: any required extension is installed in this schema.
  await setup.query(`SET search_path TO ${schema}`)
  for (const file of files.filter((name) => name < '122_')) await migrate(file)

  await setup.query('INSERT INTO users (id, feishu_union_id, name) VALUES ($1, $2, $3)', [userId, unionId, '顺序测试业务员'])
  await setup.query("INSERT INTO role_assignments (user_id, role_id) SELECT $1, id FROM roles WHERE code = 'sales'", [userId])
  await setup.query("INSERT INTO auth_sessions (id, union_id, name, expires_at) VALUES ($1, $2, '顺序测试业务员', now() + interval '10 minutes')", [sessionId, unionId])
  const history = Array.from({ length: 103 }, () => randomUUID())
  const batch = randomUUID()
  const historicalDate = '2026-10-01T01:00:00Z'
  await setup.query(`INSERT INTO quotes (id, status, owner_id, payload, created_at, updated_at, upload_batch_id, upload_seq)
    SELECT id, 'business_confirmation', $2, jsonb_build_object('fields', jsonb_build_object('SKU', n::text)),
      $3::timestamptz + greatest(n - 3, 0) * interval '1 minute', $3::timestamptz,
      CASE WHEN n <= 3 THEN $4::uuid END, CASE WHEN n <= 3 THEN n END
    FROM unnest($1::uuid[]) WITH ORDINALITY AS input(id, n) ORDER BY n DESC`, [history, userId, historicalDate, batch])
  const before = await businessRows(history)
  for (const file of files.filter((name) => name >= '122_')) await migrate(file)
  const positionTable = await setup.query("SELECT to_regclass('quote_list_positions') IS NOT NULL AS exists")
  assert.equal(positionTable.rows[0].exists, true, 'Historical quotes need shared positions before new copies can be placed')
  assert.deepEqual((await positions()).map((row) => row.id), history)
  assert.deepEqual(await businessRows(history), before)
  console.info('PASS history and batch row order, with 103 unchanged business records')

  const notifications: Array<{ recordId: string; localId: string; action: string }> = []
  setup.on('notification', ({ payload }) => { if (payload) notifications.push(JSON.parse(payload)) })
  await setup.query('LISTEN aibj_quote_updated')
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'probe_session' }), pool)
  const headers = { cookie: `probe_session=${sessionId}` }
  const copy = (id: string, key = randomUUID()) => app.inject({ method: 'POST', url: `/api/quotes/${id}/copy`, headers: { ...headers, 'idempotency-key': key } })
  const copyId = async (id: string, key?: string) => {
    const response = await copy(id, key)
    assert.equal(response.statusCode, 200, response.body)
    return response.json().quote.localId as string
  }
  const create = async (owner = userId, createdAt = historicalDate) => (await pool.query<{ id: string }>(
    "INSERT INTO quotes (owner_id, status, created_at) VALUES ($1, 'business_confirmation', $2) RETURNING id", [owner, createdAt],
  )).rows[0].id
  try {
    const source = history[99]
    const added = await create()
    assert.deepEqual((await positions()).at(-1), { id: added, position: 104 })
    const key = randomUUID()
    const firstCopy = await copyId(source, key)
    assert.deepEqual((await positions()).slice(99, 102), [firstCopy, source, history[100]].map((id, i) => ({ id, position: 100 + i })))
    const secondCopy = await copyId(source)
    const beforeReplay = await positions()
    assert.deepEqual(beforeReplay.slice(99, 103).map((row) => row.id), [firstCopy, secondCopy, source, history[100]])
    assert.equal(await copyId(source, key), firstCopy)
    assert.deepEqual(await positions(), beforeReplay)
    assert.deepEqual(await businessRows(history), before)
    await setup.query('SELECT 1')
    assert.deepEqual(notifications.map(({ recordId, localId, action }) => [recordId, localId, action]), [
      [firstCopy, firstCopy, 'created'], [secondCopy, secondCopy, 'created'],
    ])
    const list = await app.inject({ method: 'GET', url: '/api/quotes?pageSize=10', headers })
    assert.equal(list.statusCode, 200, list.body)
    assert.deepEqual(list.json().quotes.slice(0, 7).map((row: { localId: string }) => row.localId),
      [added, history[102], history[101], history[100], source, secondCopy, firstCopy])
    console.info('PASS newest first, repeated copies below source, replay without notification, unchanged historical versions/timestamps')

    const batchKey = randomUUID()
    const missingSource = randomUUID()
    const batchCopy = () => app.inject({ method: 'POST', url: '/api/quotes/batch-copy', headers: { ...headers, 'idempotency-key': batchKey },
      payload: { recordIds: [history[3], missingSource, history[2]] } })
    const batchResponse = await batchCopy()
    assert.equal(batchResponse.statusCode, 200, batchResponse.body)
    const { copied, failed } = batchResponse.json() as { copied: string[]; failed: string[] }
    assert.equal(copied.length, 2)
    assert.deepEqual(failed, [missingSource])
    const beforeBatchReplay = await positions()
    assert.deepEqual(beforeBatchReplay.slice(2, 6).map((row) => row.id), [copied[1], history[2], copied[0], history[3]])
    assert.deepEqual((await batchCopy()).json().copied, copied)
    assert.deepEqual(await positions(), beforeBatchReplay)
    await pool.query("INSERT INTO quotes (id, owner_id, status) VALUES ($1, $2, 'business_confirmation')", [missingSource, userId])
    const completedBatch = (await batchCopy()).json() as { copied: string[]; failed: string[] }
    assert.equal(completedBatch.copied.length, 3)
    assert.deepEqual(completedBatch.failed, [])
    assert.deepEqual([completedBatch.copied[0], completedBatch.copied[2]], copied)
    assert.deepEqual((await positions()).map((row) => row.id), [...beforeBatchReplay.map((row) => row.id), completedBatch.copied[1], missingSource])
    console.info('PASS batch copy partial success, response order, replay and successful retry of a previously unavailable source')

    const retryBatch = randomUUID()
    const newBatchRow = async (seq: number) => (await pool.query<{ id: string }>(
      'INSERT INTO quotes (owner_id, created_at, upload_batch_id, upload_seq) VALUES ($1, $2, $3, $4) RETURNING id',
      [userId, historicalDate, retryBatch, seq],
    )).rows[0].id
    const batchFirst = await newBatchRow(1)
    const batchThird = await newBatchRow(3)
    const unrelated = await create()
    const batchRetried = await newBatchRow(2)
    assert.deepEqual((await positions()).slice(-4).map((row) => row.id), [batchFirst, batchThird, unrelated, batchRetried])
    await pool.query(`INSERT INTO quotes (id, payload) VALUES ($1, '{"test":"sync"}')
      ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload`, [batchFirst])
    assert.deepEqual((await positions()).slice(-4).map((row) => row.id), [batchFirst, batchThird, unrelated, batchRetried])
    console.info('PASS failed batch row appends on first successful retry, and synchronization upsert does not move it')

    const peer = randomUUID()
    await pool.query('INSERT INTO users (id, feishu_union_id, name) VALUES ($1, $2, $3)', [peer, `on_${peer}`, '另一位业务员'])
    const concurrent = await Promise.all([copyId(source), create(peer), copyId(source), create(peer), copyId(source), create(peer)])
    const afterConcurrent = await positions()
    const sourceIndex = afterConcurrent.findIndex((row) => row.id === source)
    assert.deepEqual(new Set(afterConcurrent.slice(sourceIndex - 3, sourceIndex).map((row) => row.id)), new Set([concurrent[0], concurrent[2], concurrent[4]]))
    assert.deepEqual(new Set(afterConcurrent.slice(-3).map((row) => row.id)), new Set([concurrent[1], concurrent[3], concurrent[5]]))
    assert.deepEqual(afterConcurrent.map((row) => row.position), afterConcurrent.map((_, i) => i + 1))
    const concurrentReplayKey = randomUUID()
    const [winner, replay] = await Promise.all([copyId(source, concurrentReplayKey), copyId(source, concurrentReplayKey)])
    assert.equal(replay, winner)
    assert.equal((await positions()).length, afterConcurrent.length + 1)
    console.info('PASS six concurrent operations across users and a concurrent idempotent replay with unique consecutive positions')

    const newestOwnQuote = await create()
    for (const edgeSource of [history[0], newestOwnQuote]) {
      const edgeCopy = await copyId(edgeSource)
      const ordered = (await positions()).map((row) => row.id).reverse()
      assert.equal(ordered[ordered.indexOf(edgeSource) + 1], edgeCopy)
    }
    assert.deepEqual(await businessRows(history), before)
    console.info('PASS copies below oldest and newest sources, with original quote content unchanged')

    const firstTx = await pool.connect()
    const secondTx = await pool.connect()
    try {
      const pid = (await firstTx.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0].pid
      await firstTx.query('BEGIN')
      const insert = 'INSERT INTO quotes (created_at) VALUES ($1) RETURNING id'
      const first = await firstTx.query(insert, ['2026-10-02T01:00:00Z'])
      const competing = secondTx.query(insert, ['2026-10-03T01:00:00Z'])
      // Keep a rejection handler attached while waiting for the blocked transaction.
      void competing.catch(() => undefined)
      await waitForBlockedQuery(pid)
      const second = await firstTx.query(insert, ['2026-10-03T01:00:00Z'])
      await firstTx.query('COMMIT')
      const third = await competing
      assert.deepEqual((await positions()).slice(-3).map((row) => row.id), [first, second, third].map((result) => result.rows[0].id))
    } finally {
      await firstTx.query('ROLLBACK')
      firstTx.release()
      secondTx.release()
    }
    console.info('PASS concurrent multi-date writes do not deadlock with business record number assignment')

    const rollbackBaseline = await positions()
    await setup.query(`CREATE FUNCTION reject_probe_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'verify_quote_copy_rollback'; END; $$`)
    await setup.query('CREATE TRIGGER probe_reject_snapshot BEFORE INSERT ON quote_snapshots FOR EACH ROW EXECUTE FUNCTION reject_probe_snapshot()')
    const rollbackKey = randomUUID()
    assert.equal((await copy(source, rollbackKey)).statusCode, 500)
    assert.deepEqual(await positions(), rollbackBaseline)
    assert.equal((await pool.query('SELECT 1 FROM quote_copy_requests WHERE idempotency_key = $1', [rollbackKey])).rowCount, 0)
    await setup.query('DROP TRIGGER probe_reject_snapshot ON quote_snapshots')
    assert.ok(await copyId(source, rollbackKey))
    console.info('PASS copy failure rolls back its position, shifts and request claim; same request can retry')

    const deleteTx = await pool.connect()
    try {
      const deleteBaseline = await positions()
      const pid = (await deleteTx.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0].pid
      await deleteTx.query('BEGIN')
      await deleteTx.query('UPDATE quotes SET deleted_at = now() WHERE id = $1', [history[0]])
      const pendingCopy = copy(history[0])
      void pendingCopy.catch(() => undefined)
      await waitForBlockedQuery(pid)
      await deleteTx.query('COMMIT')
      assert.equal((await pendingCopy).statusCode, 404)
      assert.deepEqual(await positions(), deleteBaseline)
      assert.deepEqual(await businessRows(history.slice(1)), before.filter((row) => row.id !== history[0]))
    } finally {
      await deleteTx.query('ROLLBACK')
      deleteTx.release()
    }
    console.info('PASS copy rechecks concurrent source deletion, without moving other quotes')
  } finally { await app.close() }
} finally {
  await pool.end()
  if (created) await setup.query(`DROP SCHEMA ${schema} CASCADE`)
  await setup.end()
}
