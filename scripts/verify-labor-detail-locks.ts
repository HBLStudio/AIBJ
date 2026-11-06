import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { Pool } from 'pg'
import type { LaborQueryRow, WorkspaceRole } from '../api/src/labor-workspace-access.js'

// Never load .env or fall back to DATABASE_URL. Require an explicitly selected
// local disposable test database, on any isolated port.
if (process.env.AIBJ_TEST_MODE !== '1' || process.env.NODE_ENV !== 'test') throw new Error('Test environment required')
const connectionString = process.env.TEST_DATABASE_URL
if (!connectionString) throw new Error('TEST_DATABASE_URL required')
const target = new URL(connectionString)
const databaseName = decodeURIComponent(target.pathname.slice(1))
if (!['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)
  || !/test/i.test(databaseName)) throw new Error('TEST_DATABASE_URL must identify a local disposable test database')
const { saveLaborDetailRows } = await import('../api/src/labor-detail-save.js')
const { applyLaborSyncFromSource } = await import('../api/src/labor-sync-apply.js')
const { lockProductionLaborOrder } = await import('../api/src/production-labor-entry.js')
const pool = new Pool({ connectionString, max: 6, options: '-c statement_timeout=8000 -c lock_timeout=5000' })
const unionId = `detail-lock-probe-${randomUUID()}`
const session = { userId: null, unionId }
const roles = new Set<WorkspaceRole>(['quoter'])
const fields = { 材质: 'S925', 款式: '吊坠', 规格: '链长：40cm', 倒模重量: '1', 半成品重量: '0' }
const detailRows = (id: string) => [{ id, groupKey: '链条明细', sourceType: 'custom', fieldValues: { unitWeight: '10', unit: 'm' } }]
type Writer = 'save' | 'sync'
const fixtureIds: string[] = []

async function fixture(existing: boolean, withOrder = true) {
  const orderId = withOrder ? randomUUID() : null
  const pqId = randomUUID()
  const id = randomUUID()
  if (orderId) await pool.query("INSERT INTO production_orders (id, payload) VALUES ($1, '{}')", [orderId])
  await pool.query(
    `INSERT INTO production_quotes (id, production_order_id, source_base_token, source_table_id,
       labor_status, effective_quoter_union_id, payload)
     VALUES ($1, $2, 'detail-lock-test', 'detail-lock-test', '报价处理', $3, $4)`,
    [pqId, orderId, unionId, { fields }],
  )
  await pool.query('INSERT INTO labor_fee_confirmations (id, production_quote_id) VALUES ($1, $2)', [id, pqId])
  if (existing) await pool.query(
    'INSERT INTO labor_detail_sets (labor_fee_confirmation_id, version, rows) VALUES ($1, 4, $2)', [id, JSON.stringify(detailRows('original'))],
  )
  fixtureIds.push(id)
  return { id, production_quote_id: pqId, fields, labor_status: '报价处理', quoter_union_id: unionId } as LaborQueryRow
}

function write(kind: Writer, db: Pool, row: LaborQueryRow, source?: LaborQueryRow) {
  return kind === 'save'
    ? saveLaborDetailRows(db, { session, roles, row, body: {
      rows: detailRows('saved'), ...(source ? { syncSourceRecordId: source.id } : {}),
    } })
    : applyLaborSyncFromSource(db, {
      session, roles, row, material: 'S925', style: '吊坠', sourceFields: {}, sourceRows: detailRows('synced'),
      sourceId: source?.id ?? row.id, noteViewer: { unionId, canReadAllPrivate: false, isBoss: false },
    })
}

function gate() {
  let signal!: () => void
  const promise = new Promise<void>((resolve) => { signal = resolve })
  return { promise, signal }
}

function instrument(hook?: (sql: string) => Promise<void>, failSave = false) {
  let pid = 0
  let transaction = false
  const db = {
    query: (sql: string, values?: unknown[]) => {
      assert.equal(transaction, false, 'pool query while holding transaction connection')
      return pool.query(sql, values)
    },
    connect: async () => {
      const client = await pool.connect()
      pid = Number((await client.query('SELECT pg_backend_pid() AS pid')).rows[0].pid)
      return {
        query: async (sql: string, values?: unknown[]) => {
          if (failSave && sql.includes('INSERT INTO labor_save_records')) throw new Error('probe_save_failure')
          const result = await client.query(sql, values)
          if (sql === 'BEGIN') transaction = true
          if (sql === 'COMMIT' || sql === 'ROLLBACK') transaction = false
          await hook?.(sql)
          return result
        },
        release: () => client.release(),
      }
    },
  } as unknown as Pool
  return { db, pid: () => pid }
}

async function waitForLock(pid: () => number) {
  const deadline = Date.now() + 3000
  while (Date.now() < deadline) {
    if (pid()) {
      const result = await pool.query('SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1', [pid()])
      if (result.rows[0]?.wait_event_type === 'Lock') return
    }
    await delay(15)
  }
  throw new Error('Writer did not enter a real PostgreSQL lock wait')
}

async function inspect(row: LaborQueryRow) {
  const detail = await pool.query('SELECT version, rows FROM labor_detail_sets WHERE labor_fee_confirmation_id = $1', [row.id])
  const saves = await pool.query('SELECT version FROM labor_save_records WHERE labor_fee_confirmation_id = $1 ORDER BY version', [row.id])
  const quote = await pool.query('SELECT payload FROM production_quotes WHERE id = $1', [row.production_quote_id])
  return { detail: detail.rows, saves: saves.rows, payload: quote.rows[0].payload }
}

async function collision(firstKind: Writer, existing: boolean, withOrder: boolean) {
  const row = await fixture(existing, withOrder)
  const parentLocked = gate()
  const proceed = gate()
  const firstDb = instrument(async (sql) => {
    if (sql.includes('FOR UPDATE OF pq, l')) { parentLocked.signal(); await proceed.promise }
  })
  const secondDb = instrument()
  const secondKind = firstKind === 'save' ? 'sync' : 'save'
  const first = write(firstKind, firstDb.db, row).then(() => null, (error: unknown) => error)
  let second: Promise<unknown> | undefined
  try {
    await Promise.race([parentLocked.promise, first.then(() => { throw new Error('First writer failed before parent lock') })])
    second = write(secondKind, secondDb.db, row).then(() => null, (error: unknown) => error)
    await waitForLock(secondDb.pid)
  } finally { proceed.signal() }
  assert.equal(await first, null)
  assert.equal(await second, null)
  const result = await inspect(row)
  assert.equal(Number(result.detail[0].version), existing ? 6 : 2)
  assert.equal(result.detail[0].rows[0].id, secondKind === 'save' ? 'saved' : 'synced')
  assert.deepEqual(result.saves.map((save) => Number(save.version)), [1, 2])
  assert.equal(result.payload.fields.半成品重量, '4')
  console.log(`PASS ${firstKind} -> ${secondKind}, ${existing ? 'existing' : 'absent'} detail, order=${withOrder}: observed real lock wait, versions serialize`)
}

async function conflict(kind: Writer, change: 'submitted' | 'approved' | 'reassigned' | 'quote_deleted' | 'labor_deleted' | 'material' | 'style' | 'related') {
  const row = await fixture(true)
  const before = await inspect(row)
  const blocker = await pool.connect()
  const writerDb = instrument()
  let operation: Promise<unknown> | undefined
  try {
    await blocker.query('BEGIN')
    await lockProductionLaborOrder(blocker, row.production_quote_id)
    await blocker.query('SELECT id FROM production_quotes WHERE id = $1 FOR UPDATE', [row.production_quote_id])
    operation = write(kind, writerDb.db, row).then(() => null, (error: unknown) => error)
    await waitForLock(writerDb.pid)
    if (change === 'submitted' || change === 'approved') {
      await blocker.query('UPDATE production_quotes SET labor_status = $2 WHERE id = $1', [row.production_quote_id, change === 'submitted' ? '老板审核' : '审核通过'])
    } else if (change === 'reassigned') {
      await blocker.query("UPDATE production_quotes SET effective_quoter_union_id = 'another-union' WHERE id = $1", [row.production_quote_id])
    } else if (change === 'quote_deleted') {
      await blocker.query('UPDATE production_quotes SET deleted_at = now() WHERE id = $1', [row.production_quote_id])
    } else if (change === 'labor_deleted') {
      await blocker.query('UPDATE labor_fee_confirmations SET deleted_at = now() WHERE id = $1', [row.id])
    } else {
      const patch = change === 'material' ? { 材质: '铜' } : change === 'style' ? { 款式: '戒指' } : { 关联报价ID: 'other-related-quote' }
      await blocker.query('UPDATE production_quotes SET payload = $2 WHERE id = $1', [row.production_quote_id, { fields: { ...fields, ...patch } }])
    }
    await blocker.query('COMMIT')
    const error = await operation
    assert.ok(error instanceof Error)
    assert.equal(error.message, kind === 'sync' && ['material', 'style'].includes(change) ? 'labor_sync_material_style_mismatch' : 'labor_status_changed')
    const after = await inspect(row)
    assert.deepEqual(after.detail, before.detail)
    assert.deepEqual(after.saves, [])
    assert.equal(after.payload.fields.半成品重量, '0')
    console.log(`PASS ${kind} blocked then ${change}: refused, details and save history unchanged`)
  } finally {
    await blocker.query('ROLLBACK')
    blocker.release()
    if (operation) await operation
  }
}

async function sourceConflict(kind: Writer, deleted: boolean) {
  const row = await fixture(true)
  const source = await fixture(true)
  const before = await inspect(row)
  const blocker = await pool.connect()
  const writerDb = instrument()
  let operation: Promise<unknown> | undefined
  try {
    await blocker.query('BEGIN')
    await lockProductionLaborOrder(blocker, row.production_quote_id)
    operation = write(kind, writerDb.db, row, source).then(() => null, (error: unknown) => error)
    await waitForLock(writerDb.pid)
    await blocker.query(deleted
      ? 'UPDATE production_quotes SET deleted_at = now() WHERE id = $1'
      : "UPDATE production_quotes SET effective_quoter_union_id = 'new-quoter' WHERE id = $1", [source.production_quote_id])
    await blocker.query(
      `INSERT INTO labor_comments (labor_fee_confirmation_id, author_union_id, author_name, body, comment_type)
       VALUES ($1, 'new-quoter', 'New owner', 'Private business context after reassignment', 'quoter_note')`, [source.id],
    )
    await blocker.query('COMMIT')
    const error = await operation
    assert.ok(error instanceof Error, 'A source no longer visible must not be copied')
    assert.equal(error.message, 'labor_status_changed')
    assert.deepEqual(await inspect(row), before)
    assert.equal(Number((await pool.query('SELECT count(*) FROM labor_comments WHERE labor_fee_confirmation_id = $1', [row.id])).rows[0].count), 0)
    console.log(`PASS ${kind} source ${deleted ? 'deleted' : 'reassigned'} while waiting: no new source notes or details copied`)
  } finally {
    await blocker.query('ROLLBACK')
    blocker.release()
    if (operation) await operation
  }
}

try {
  assert.equal((await pool.query('SELECT current_database() AS name')).rows[0].name, databaseName)
  for (const first of ['save', 'sync'] as const) {
    for (const existing of [false, true]) {
      for (const withOrder of [false, true]) await collision(first, existing, withOrder)
    }
  }
  for (const kind of ['save', 'sync'] as const) {
    for (const change of ['submitted', 'approved', 'reassigned', 'quote_deleted', 'labor_deleted', 'material', 'style', 'related'] as const) {
      await conflict(kind, change)
    }
    const row = await fixture(true)
    const before = await inspect(row)
    await assert.rejects(write(kind, instrument(undefined, true).db, row), /probe_save_failure/)
    assert.deepEqual(await inspect(row), before)
    console.log(`PASS ${kind} late save-record failure rolls back real detail and payload writes`)
    await sourceConflict(kind, false)
    await sourceConflict(kind, true)
  }
  console.log(JSON.stringify({ passed: 30, fixtureIds, note: 'Fixtures remain only in the explicitly assigned disposable test database.' }))
} finally { await pool.end() }
