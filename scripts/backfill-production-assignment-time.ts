import '../shared/load-env.js'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFile, mkdir, open, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { Client } from 'pg'
import { productionPushTimeJoinsSql, productionPushedAtSql } from '../api/src/production-pushed-at.js'
import { planProductionAssignmentTimeBackfill as plan, type AssignmentTimeBackfillRow, type AssignmentTimeBackfillHistory } from './production-assignment-time-backfill-plan.js'

type Audit = AssignmentTimeBackfillHistory & { id: string; created_at: string }
type Entry = { original: AssignmentTimeBackfillRow; business_id: string; assigned_at: string | null; history: Audit[] | null }
type Inventory = { at: string; release: string; rows: Entry[] }
const [mode, inventoryFile] = process.argv.slice(2)
assert.ok(mode === '--complete' && inventoryFile, 'Usage: --complete <read-only inventory>')
const inventory: Inventory = JSON.parse(await readFile(path.resolve(inventoryFile), 'utf8'))
const requested = inventory.rows.filter(entry => plan(entry.original, entry.assigned_at, entry.history ?? []))
assert.ok(requested.length > 0, 'Reviewed inventory contains no eligible completed nodes')
assert.equal(new Set(requested.map(entry => entry.original.id)).size, requested.length)
const batchId = `production-assignment-time-${new Date().toISOString().replace(/\D/g, '').slice(0, 17)}`
const directory = path.resolve(process.env.ASSIGNMENT_TIME_BACKFILL_DIR || 'data/maintenance', batchId)
const action = 'production_order.assignment_time_backfill'
const reason = '按用户2026-11-12明确要求，对历史已经完成业务指派跟单节点、指派时间仍为空的生产单，使用本单创建时间补录；不是实际办理时间，不修改人员或流程。'
const client = new Client({ connectionString: process.env.DATABASE_URL, application_name: batchId, connectionTimeoutMillis: 5000 })
const digest = (text: string) => createHash('sha256').update(text).digest('hex')
const targets: Entry[] = []
let backupSha256 = ''
const skipped: string[] = []
const histories = async (db: Client, ids: string[]) => (await db.query<{ entity_id: string; history: Audit[] }>(`SELECT entity_id,jsonb_agg(to_jsonb(a) ORDER BY created_at,id) AS history
  FROM audit_logs a WHERE entity_type='production_order' AND entity_id=ANY($1::uuid[]) GROUP BY entity_id ORDER BY entity_id`, [ids])).rows
const rows = async (db: Client, ids: string[]) => (await db.query<{ original: AssignmentTimeBackfillRow }>('SELECT to_jsonb(po) AS original FROM production_orders po WHERE po.id=ANY($1::uuid[]) ORDER BY po.id', [ids])).rows
const times = async (db: Client, ids: string[]) => (await db.query<{ id: string; assigned_at: string | null }>(`SELECT po.id, ${productionPushedAtSql}::text AS assigned_at
  FROM production_orders po ${productionPushTimeJoinsSql} WHERE po.id=ANY($1::uuid[]) ORDER BY po.id`, [ids])).rows
const batchAudits = async (db: Client) => (await db.query(`SELECT id,entity_id,action,actor_id,source,created_at,before_value,after_value FROM audit_logs
  WHERE action=$1 AND after_value->>'batchId'=$2 ORDER BY entity_id`, [action, batchId])).rows
const related = async (db: Client, ids: string[]) => (await db.query(`SELECT * FROM (SELECT 'production_quote' AS kind,to_jsonb(pq) AS original FROM production_quotes pq WHERE pq.production_order_id=ANY($1::uuid[])
  UNION ALL SELECT 'labor',to_jsonb(l) FROM labor_fee_confirmations l JOIN production_quotes pq ON pq.id=l.production_quote_id WHERE pq.production_order_id=ANY($1::uuid[])
  UNION ALL SELECT 'contract',to_jsonb(c) FROM supplier_contracts c JOIN production_quotes pq ON pq.id=c.production_quote_id WHERE pq.production_order_id=ANY($1::uuid[])) related_rows
  ORDER BY kind,original->>'id'`, [ids])).rows
let baseline: { orders: Awaited<ReturnType<typeof rows>>; histories: Awaited<ReturnType<typeof histories>>; related: Awaited<ReturnType<typeof related>> }

async function appendCorrections() {
  for (const entry of targets) {
    const correction = plan(entry.original, entry.assigned_at, entry.history ?? [])!
    assert.ok(correction)
    await client.query(`INSERT INTO audit_logs(id,actor_id,action,entity_type,entity_id,before_value,after_value,source)
      VALUES($1,NULL,$2,'production_order',$3,$4,$5,'user_requested_correction')`, [randomUUID(), action, entry.original.id,
      { assignedAt: null }, { ...correction, reason, batchId, backupSha256 }])
  }
}
async function verify(db: Client, filled: boolean) {
  const ids = targets.map(entry => entry.original.id).sort()
  assert.deepEqual(await rows(db, ids), baseline.orders, 'No production data, workflow, personnel or update time may change')
  assert.deepEqual(await related(db, ids), baseline.related, 'Related labor and contracts must remain intact')
  const currentHistory = await histories(db, ids)
  for (const entry of currentHistory) {
    const original = baseline.histories.find(item => item.entity_id === entry.entity_id)!
    assert.deepEqual(entry.history.filter(event => event.action !== action || (event.after_value as Record<string, unknown>)?.batchId !== batchId), original.history)
  }
  const audits = await batchAudits(db)
  assert.equal(audits.length, filled ? targets.length : 0)
  for (const audit of audits) {
    const entry = targets.find(item => item.original.id === audit.entity_id)!
    assert.equal(audit.source, 'user_requested_correction'); assert.equal(audit.actor_id, null)
    assert.deepEqual(audit.before_value, { assignedAt: null })
    assert.deepEqual(audit.after_value, { ...plan(entry.original, null, entry.history ?? []), reason, batchId, backupSha256 })
    assert.ok(new Date(audit.created_at).getTime() >= Date.parse(inventory.at), 'Audit time is real recording time, not the substituted date')
  }
  for (const current of await times(db, ids)) {
    const entry = targets.find(item => item.original.id === current.id)!
    if (filled) {
      const exact = (await db.query<{ matches: boolean }>('SELECT $1::timestamptz = $2::timestamptz AS matches', [current.assigned_at, entry.original.created_at])).rows[0]
      assert.equal(exact.matches, true, 'Backfill must preserve full timestamp precision')
      assert.equal(plan(entry.original, current.assigned_at, entry.history ?? []), null, 'Repeat planning must not create another correction')
    } else assert.equal(current.assigned_at, null)
  }
}

async function executeBackfill() {
try {
  await client.connect()
  await client.query('BEGIN ISOLATION LEVEL READ COMMITTED')
  await client.query("SET LOCAL lock_timeout='5s'")
  await client.query("SET LOCAL statement_timeout='30s'")
  await client.query("SELECT pg_advisory_xact_lock(hashtext('production-assignment-time-backfill'))")
  const ids = requested.map(entry => entry.original.id).sort()
  const locked = (await client.query<{ original: AssignmentTimeBackfillRow }>('SELECT to_jsonb(po) AS original FROM production_orders po WHERE po.id=ANY($1::uuid[]) ORDER BY po.id FOR UPDATE', [ids])).rows
  assert.equal(locked.length, ids.length)
  const currentHistory = await histories(client, ids)
  const currentTimes = await times(client, ids)
  for (const current of locked) {
    const entry: Entry = { original: current.original, business_id: requested.find(item => item.original.id === current.original.id)!.business_id,
      assigned_at: currentTimes.find(item => item.id === current.original.id)!.assigned_at,
      history: currentHistory.find(item => item.entity_id === current.original.id)?.history ?? [] }
    if (plan(entry.original, entry.assigned_at, entry.history ?? [])) targets.push(entry)
    else skipped.push(entry.business_id)
  }
  if (!targets.length) {
    await client.query('ROLLBACK')
    console.log(JSON.stringify({ batchId, requested: requested.length, filled: 0, skipped, alreadyHandled: true }))
    return
  }
  const targetIds = targets.map(entry => entry.original.id).sort()
  baseline = { orders: await rows(client, targetIds), histories: await histories(client, targetIds), related: await related(client, targetIds) }
  await mkdir(directory, { recursive: true })
  const backup = JSON.stringify({ batchId, at: new Date().toISOString(), inventory, targets, baseline }, null, 2)
  const backupFile = await open(path.join(directory, 'before.json'), 'wx')
  try { await backupFile.writeFile(backup, 'utf8'); await backupFile.sync() } finally { await backupFile.close() }
  backupSha256 = digest(backup)
  await verify(client, false)
  await client.query('SAVEPOINT backfill_rehearsal')
  await appendCorrections()
  await verify(client, true)
  await client.query('ROLLBACK TO SAVEPOINT backfill_rehearsal')
  await verify(client, false)
  const independent = new Client({ connectionString: process.env.DATABASE_URL, application_name: batchId+'-verify' })
  try {
    await independent.connect(); await independent.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    await verify(independent, false); await independent.query('ROLLBACK')
  } finally { await independent.end() }
  await writeFile(path.join(directory, 'rehearsal.json'), JSON.stringify({ batchId, backupSha256, count: targets.length, rolledBackAndIndependentlyVerified: true }, null, 2))
  assert.equal(digest(await readFile(path.join(directory, 'before.json'), 'utf8')), backupSha256)
  await appendCorrections(); await verify(client, true); await client.query('COMMIT')
  const independentAfter = new Client({ connectionString: process.env.DATABASE_URL, application_name: batchId+'-after' })
  try {
    await independentAfter.connect(); await independentAfter.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    await verify(independentAfter, true); await independentAfter.query('ROLLBACK')
  } finally { await independentAfter.end() }
  const result = { batchId, at: new Date().toISOString(), requested: requested.length, filled: targets.length, skipped,
    backupSha256, directory, independentVerification: true, rollbackRehearsal: true, originalBusinessDataUnchanged: true, originalAuditsUnchanged: true }
  await writeFile(path.join(directory, 'applied.json'), JSON.stringify(result, null, 2))
  console.log(JSON.stringify(result, null, 2))
} catch (error) {
  await client.query('ROLLBACK').catch(() => undefined)
  console.error(error instanceof Error ? error.message.slice(0, 500) : 'Assignment time correction failed')
  process.exitCode = 1
} finally { await client.end() }
}
await executeBackfill()
