import '../shared/load-env.js'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { copyFile, mkdir, open, readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { Client } from 'pg'
import { isTestRecord, TEST_RECORD_OWNER_UNION_ID as owner } from '../shared/test-records.js'
import { CONTRACT_WORKSPACE_VISIBLE_SQL } from '../api/src/labor-workspace-access.js'
import { contractUnassignedPurchaserSql } from '../api/src/contract-list-category.js'
import { buildTestRecordMaintenancePlan, type BusinessRow, type TestRecordInventory } from './test-record-maintenance-plan.js'

const mode = process.argv[2]
assert.ok(['--prepare', '--rehearse', '--apply', '--verify'].includes(mode), 'Choose --prepare, --rehearse, --apply or --verify')
const directory = path.resolve('data/maintenance/test-records-20261113-v4')
const batchId = 'test-records-20261113'
const migration = '127_test_record_isolation.sql'
const contractNumbers = ['HT202609230033', 'HT202609230034', 'HT202609230035', 'HT202609230036',
  'HT202609240052', 'HT202609240053', 'HT202609300010', 'HT202609300011', 'HT202610150030'].sort()
const businessTables = ['quotes', 'production_orders', 'production_quotes'] as const
const options = { connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 }
const digest = (text: string | Buffer) => createHash('sha256').update(text).digest('hex')
const maintenanceScriptSha256 = digest(await readFile(new URL(import.meta.url)))
const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical)
  : value && typeof value === 'object'
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)])) : value
const same = (a: unknown, b: unknown, reason: string) => assert.deepEqual(canonical(a), canonical(b), reason)
const object = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
type Backup = {
  batchId: string
  at: string
  migrationSha256: string
  release: unknown
  actor: { id: string; feishu_union_id: string }
  removedContractIds: string[]
  removedProductionQuoteIds: string[]
  marked: Record<keyof TestRecordInventory, string[]>
  rows: Record<keyof TestRecordInventory, BusinessRow[]>
  contracts: BusinessRow[]
  labor: BusinessRow[]
  existingAudits: BusinessRow[]
  exports: BusinessRow[]
  exportItems: BusinessRow[]
  history: Record<string, unknown[]>
  assets: BusinessRow[]
  files: Array<{ id: string; source: string; backup: string; sha256: string; size: number }>
}
async function save(filename: string, value: unknown) {
  const handle = await open(path.join(directory, filename), 'wx')
  try { await handle.writeFile(JSON.stringify(value, null, 2)); await handle.sync() } finally { await handle.close() }
}
async function inventory(db: Client) {
  const result = {} as TestRecordInventory
  for (const table of businessTables) {
    result[table] = (await db.query<{ original: BusinessRow }>(`SELECT to_jsonb(r) AS original FROM ${table} r ORDER BY id`)).rows.map(row => row.original)
  }
  return result
}
async function unassigned(db: Client) {
  return (await db.query<{ id: string; production_quote_id: string; business_id: string }>(`SELECT c.id,c.production_quote_id,b.business_id
    FROM supplier_contracts c JOIN production_quotes pq ON pq.id=c.production_quote_id
    JOIN business_record_ids b ON b.module='contract' AND b.record_id=c.id
    WHERE c.deleted_at IS NULL AND pq.deleted_at IS NULL AND ${CONTRACT_WORKSPACE_VISIBLE_SQL}
      AND ${contractUnassignedPurchaserSql} ORDER BY b.business_id`)).rows
}
async function originals(db: Client, table: string, ids: string[]) {
  return (await db.query<{ original: BusinessRow }>(`SELECT to_jsonb(r) AS original FROM ${table} r WHERE id=ANY($1::uuid[]) ORDER BY id`, [ids])).rows.map(row => row.original)
}
async function assertNoPendingWork(db: Client, backup: Backup) {
  const ids = [...backup.contracts.map(row => row.id), ...Object.values(backup.rows).flat().map(row => row.id), ...backup.labor.map(row => row.id)]
  const counts = (await db.query(`SELECT
    (SELECT count(*) FROM outbox_messages WHERE (aggregate_id=ANY($1::uuid[]) OR payload::text LIKE ANY($2::text[]))
      AND status NOT IN ('sent','completed','archived'))::int AS outbox,
    (SELECT count(*) FROM jobs WHERE payload::text LIKE ANY($2::text[]) AND status NOT IN ('completed','archived','failed'))::int AS jobs`,
  [ids, ids.map(id => `%${id}%`)])).rows[0]
  assert.equal(counts.outbox, 0, 'Pending external work appeared')
  assert.equal(counts.jobs, 0, 'Pending background work appeared')
}
async function relatedHistory(db: Client, rows: Backup['rows'], labor: BusinessRow[], contracts: BusinessRow[]) {
  const result: Record<string, unknown[]> = {}
  const relations: Array<[string, string, string[]]> = [
    ...['quote_save_records', 'quote_snapshots', 'quote_calculations', 'quote_reference_selections', 'quote_detail_sets', 'quote_comments']
      .map(table => [table, 'quote_id', rows.quotes.map(row => row.id)] as [string, string, string[]]),
    ...['labor_save_records', 'labor_detail_sets', 'labor_comments']
      .map(table => [table, 'labor_fee_confirmation_id', labor.map(row => row.id)] as [string, string, string[]]),
    ['contract_save_records', 'supplier_contract_id', contracts.map(row => row.id)],
    ['production_order_comments', 'production_order_id', rows.production_orders.map(row => row.id)],
  ]
  for (const [table, foreign, ids] of relations) {
    result[table] = (await db.query(`SELECT to_jsonb(r) AS original FROM ${table} r WHERE ${foreign}=ANY($1::uuid[]) ORDER BY to_jsonb(r)::text`, [ids])).rows.map(row => row.original)
  }
  for (const comments of ['quote', 'labor', 'production_order']) {
    const ids = result[`${comments}_comments`].map(row => String(object(row).id))
    const table = `${comments}_comment_attachments`
    result[table] = (await db.query(`SELECT to_jsonb(r) AS original FROM ${table} r WHERE comment_id=ANY($1::uuid[]) ORDER BY to_jsonb(r)::text`, [ids])).rows.map(row => row.original)
  }
  return result
}
async function relatedExports(db: Client, contracts: BusinessRow[]) {
  const exports = (await db.query<{ original: BusinessRow }>(`SELECT DISTINCT to_jsonb(e) AS original FROM contract_export_records e
    JOIN contract_export_items i ON i.export_id=e.id WHERE i.contract_id=ANY($1::uuid[])`, [contracts.map(row => row.id)])).rows.map(row => row.original).sort((a, b) => a.id.localeCompare(b.id))
  const exportItems = (await db.query<{ original: BusinessRow }>('SELECT to_jsonb(i) AS original FROM contract_export_items i WHERE export_id=ANY($1::uuid[]) ORDER BY id', [exports.map(row => row.id)])).rows.map(row => row.original)
  return { exports, exportItems }
}
async function prepare(db: Client) {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
  const actor = (await db.query('SELECT id,feishu_union_id FROM users WHERE feishu_union_id=$1 AND is_active=true', [owner])).rows
  assert.equal(actor.length, 1, 'Verified account is unavailable')
  const targets = await unassigned(db)
  same(targets.map(row => row.business_id), contractNumbers, 'Current unassigned contracts differ from the reviewed nine')
  const all = await inventory(db)
  const marked = buildTestRecordMaintenancePlan(all)
  const rows = Object.fromEntries(businessTables.map(table => [table, all[table].filter(row =>
    marked[table].includes(row.id) || (table === 'production_quotes' && targets.some(target => target.production_quote_id === row.id)))])) as Backup['rows']
  const pqIds = rows.production_quotes.map(row => row.id)
  const contracts = (await db.query<{ original: BusinessRow }>('SELECT to_jsonb(c) AS original FROM supplier_contracts c WHERE production_quote_id=ANY($1::uuid[]) ORDER BY id', [pqIds])).rows.map(row => row.original)
  const labor = (await db.query<{ original: BusinessRow }>('SELECT to_jsonb(l) AS original FROM labor_fee_confirmations l WHERE production_quote_id=ANY($1::uuid[]) ORDER BY id', [pqIds])).rows.map(row => row.original)
  const ids = [...Object.values(rows).flat().map(row => row.id), ...contracts.map(row => row.id), ...labor.map(row => row.id)]
  const existingAudits = (await db.query<{ original: BusinessRow }>('SELECT to_jsonb(a) AS original FROM audit_logs a WHERE entity_id=ANY($1::uuid[]) ORDER BY id', [ids])).rows.map(row => row.original)
  const { exports, exportItems } = await relatedExports(db, contracts)
  const history = await relatedHistory(db, rows, labor, contracts)
  const assetIds = [...new Set(JSON.stringify({ rows, contracts, labor, existingAudits, exports, exportItems, history }).match(/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gi) ?? [])]
  const assets = await originals(db, 'file_assets', assetIds)
  const backup: Backup = { batchId, at: new Date().toISOString(), migrationSha256: digest(await readFile(path.resolve('db/migrations', migration))),
    release: JSON.parse(await readFile('deploy/state.json', 'utf8')), actor: actor[0],
    removedContractIds: targets.map(row => row.id).sort(), removedProductionQuoteIds: targets.map(row => row.production_quote_id).sort(),
    marked, rows, contracts, labor, existingAudits, exports, exportItems, history, assets, files: [] }
  await assertNoPendingWork(db, backup)
  await db.query('ROLLBACK')
  await mkdir(path.join(directory, 'media'), { recursive: true })
  const root = path.resolve(process.env.BUSINESS_DATA_DIR || 'data')
  for (const asset of assets) {
    const source = path.resolve(root, String(asset.storage_path))
    const relative = path.relative(root, source)
    assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative), 'Asset path escaped business data')
    const content = await readFile(source)
    assert.equal(digest(content), asset.sha256, 'Asset content differs from saved metadata')
    const destination = path.join(directory, 'media', asset.id)
    await copyFile(source, destination, 1)
    assert.equal(digest(await readFile(destination)), asset.sha256)
    backup.files.push({ id: asset.id, source, backup: destination, sha256: digest(content), size: content.length })
  }
  await save('before.json', backup)
  console.log(JSON.stringify({ prepared: true, contracts: targets.length,
    marked: Object.fromEntries(businessTables.map(table => [table, { total: marked[table].length,
      active: rows[table].filter(row => marked[table].includes(row.id) && !row.deleted_at).length }])),
    relatedLabor: labor.length, archivedExports: exports.length, backedUpFiles: backup.files.length, directory }, null, 2))
}
function deletionIds(backup: Backup) {
  assert.equal(backup.removedContractIds.length, 9)
  assert.equal(backup.removedProductionQuoteIds.length, 9)
  return { contracts: backup.removedContractIds, productionQuotes: backup.removedProductionQuoteIds }
}
async function verify(db: Client, backup: Backup, applied: boolean, sha: string) {
  const removed = deletionIds(backup)
  for (const table of businessTables) {
    const current = await originals(db, table, backup.rows[table].map(row => row.id))
    assert.equal(current.length, backup.rows[table].length)
    for (const row of current) {
      const before = backup.rows[table].find(item => item.id === row.id)!
      if (!applied) { same(row, before, `${table} rollback changed original row`); continue }
      const expected = structuredClone(before)
      const payload = object(expected.payload)
      if (backup.marked[table].includes(row.id)) payload.testRecordOwnerUnionId = owner
      if (table === 'production_quotes' && removed.productionQuotes.includes(row.id)) payload.contractWorkspaceDeletion = object(row.payload).contractWorkspaceDeletion
      expected.payload = payload
      expected.updated_at = row.updated_at
      same(row, expected, `${table} changed business values`)
      if (table === 'production_quotes' && removed.productionQuotes.includes(row.id)) {
        assert.equal(object(object(row.payload).contractWorkspaceDeletion).batchId, batchId)
      }
    }
  }
  const currentContracts = await originals(db, 'supplier_contracts', backup.contracts.map(row => row.id))
  assert.equal(currentContracts.length, backup.contracts.length, 'A protected contract disappeared')
  for (const row of currentContracts) {
    const expected = structuredClone(backup.contracts.find(item => item.id === row.id)!)
    if (applied && removed.contracts.includes(row.id)) {
      assert.ok(row.deleted_at)
      assert.equal(Number(row.version), Number(expected.version) + 1)
      expected.deleted_at = row.deleted_at
      expected.version = row.version
      expected.updated_at = row.updated_at
    }
    same(row, expected, 'Contract cleanup changed other business fields')
  }
  same(await originals(db, 'labor_fee_confirmations', backup.labor.map(row => row.id)), backup.labor, 'Labor records changed')
  same(await relatedExports(db, backup.contracts), { exports: backup.exports, exportItems: backup.exportItems }, 'Complete archived export relationship set changed')
  same(await relatedHistory(db, backup.rows, backup.labor, backup.contracts), backup.history, 'Complete save and snapshot history changed')
  same(await originals(db, 'file_assets', backup.assets.map(row => row.id)), backup.assets, 'Attachment metadata changed')
  same(await originals(db, 'audit_logs', backup.existingAudits.map(row => row.id)), backup.existingAudits, 'Historical audit changed')
  const added = (await db.query('SELECT entity_id,before_value,after_value FROM audit_logs WHERE after_value->>\'batchId\'=$1', [batchId])).rows
  const entityIds = [...Object.values(backup.rows).flat().map(row => row.id), ...backup.contracts.map(row => row.id), ...backup.labor.map(row => row.id)]
  const allAudits = (await db.query<{ original: BusinessRow }>('SELECT to_jsonb(a) AS original FROM audit_logs a WHERE entity_id=ANY($1::uuid[]) ORDER BY id', [entityIds])).rows.map(row => row.original)
  same(allAudits.filter(row => object(row.after_value).batchId !== batchId), backup.existingAudits, 'Complete original audit set changed')
  const expectedAuditIds = applied ? [...Object.values(backup.rows).flat().map(row => row.id), ...removed.contracts].sort() : []
  same(added.map(row => row.entity_id).sort(), expectedAuditIds, 'Maintenance audit set differs')
  for (const row of added) assert.equal(row.after_value.backupSha256, sha)
  assert.equal((await unassigned(db)).length, applied ? 0 : 9)
  await assertNoPendingWork(db, backup)
}
async function independent(backup: Backup, applied: boolean, sha: string) {
  const db = new Client({ ...options, application_name: `${batchId}-independent` })
  try {
    await db.connect()
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    await verify(db, backup, applied, sha)
    await db.query('ROLLBACK')
  } finally { await db.end() }
  for (const file of backup.files) {
    assert.equal(digest(await readFile(file.source)), file.sha256, 'Original attachment changed')
    assert.equal(digest(await readFile(file.backup)), file.sha256, 'Backup attachment changed')
  }
}
async function mutate(db: Client, backup: Backup, sha: string) {
  const removed = deletionIds(backup)
  for (const table of businessTables) {
    await db.query(`UPDATE ${table} SET payload=jsonb_set(payload,'{testRecordOwnerUnionId}',to_jsonb($2::text),true)
      WHERE id=ANY($1::uuid[]) AND payload->>'testRecordOwnerUnionId' IS DISTINCT FROM $2`, [backup.marked[table], owner])
  }
  const at = (await db.query('SELECT clock_timestamp()::text AS at')).rows[0].at
  await db.query(`UPDATE production_quotes SET payload=jsonb_set(payload,'{contractWorkspaceDeletion}',$2::jsonb,true)
    WHERE id=ANY($1::uuid[])`, [removed.productionQuotes, { batchId, at, reason: '用户明确要求删除当前9条未分配采购员合同，保留工费与归档资料' }])
  const changed = await db.query('UPDATE supplier_contracts SET deleted_at=$2::timestamptz,version=version+1 WHERE id=ANY($1::uuid[]) AND deleted_at IS NULL RETURNING id', [removed.contracts, at])
  same(changed.rows.map(row => row.id).sort(), removed.contracts, 'Cleanup set differs from reviewed contracts')
  const entityTypes = { quotes: 'quote', production_orders: 'production_order', production_quotes: 'production_quote' }
  const auditRows = [...businessTables.flatMap(table => backup.rows[table].map(row => ({ row, type: entityTypes[table], action: 'ops.record.test_scope' }))),
    ...backup.contracts.filter(row => removed.contracts.includes(row.id)).map(row => ({ row, type: 'supplier_contract', action: 'ops.contract.clear_unassigned' }))]
  for (const { row, type, action } of auditRows) {
    await db.query(`INSERT INTO audit_logs(id,actor_id,action,entity_type,entity_id,before_value,after_value,source)
      VALUES($1,NULL,$2,$3,$4,$5,$6,'user_requested_maintenance')`,
    [randomUUID(), action, type, row.id, row, { batchId, at, backupSha256: sha, requestedByUnionId: owner,
      testRecord: isTestRecord(row) || backup.marked.production_orders.includes(row.id) || backup.marked.production_quotes.includes(row.id),
      deletedContract: removed.contracts.includes(row.id) }])
  }
}

const db = new Client({ ...options, application_name: `${batchId}${mode}` })
try {
  await mkdir(directory, { recursive: true })
  await db.connect()
  if (mode === '--prepare') await prepare(db)
  else {
    const text = await readFile(path.join(directory, 'before.json'), 'utf8')
    const sha = digest(text)
    const backup = JSON.parse(text) as Backup
    assert.equal(backup.batchId, batchId)
    assert.equal(backup.actor.feishu_union_id, owner)
    assert.equal(digest(await readFile(path.resolve('db/migrations', migration))), backup.migrationSha256, 'Reviewed migration changed')
    if (mode === '--verify') {
      const applied = JSON.parse(await readFile(path.join(directory, 'applied.json'), 'utf8'))
      assert.equal(applied.backupSha256, sha)
      await independent(backup, true, sha)
      await save(`verification-${Date.now()}.json`, { verified: true, at: new Date().toISOString(), backupSha256: sha })
      console.log(JSON.stringify({ verified: true, removedContracts: 9, originalLaborAndArchivesPreserved: true, directory }))
    } else {
      if (mode === '--apply') {
        const rehearsals = (await readdir(directory)).filter(name => /^rehearsal-\d+\.json$/.test(name)).sort()
        assert.ok(rehearsals.length, 'A current, independently verified rollback rehearsal is required')
        const rehearsal = JSON.parse(await readFile(path.join(directory, rehearsals[rehearsals.length - 1]), 'utf8'))
        assert.equal(rehearsal.backupSha256, sha)
        assert.equal(rehearsal.maintenanceScriptSha256, maintenanceScriptSha256, 'Maintenance changed after rehearsal')
        assert.equal(rehearsal.independentRollbackVerified, true)
      }
      const transactionStarted = Date.now()
      await db.query('BEGIN ISOLATION LEVEL READ COMMITTED')
      await db.query("SET LOCAL lock_timeout='5s'")
      await db.query("SET LOCAL statement_timeout='60s'")
      assert.equal((await db.query("SELECT pg_try_advisory_xact_lock(hashtextextended('aibj.schema_migrations',0)) AS locked")).rows[0].locked, true)
      // CREATE TRIGGER needs these locks anyway. NOWAIT avoids holding rows
      // while waiting to upgrade table locks or overlooking old-rule inserts.
      await db.query('LOCK TABLE quotes,production_orders,production_quotes,supplier_contracts IN SHARE ROW EXCLUSIVE MODE NOWAIT')
      for (const table of businessTables) await db.query(`SELECT id FROM ${table} WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE`, [backup.rows[table].map(row => row.id)])
      await db.query('SELECT id FROM supplier_contracts WHERE production_quote_id=ANY($1::uuid[]) ORDER BY id FOR UPDATE', [backup.rows.production_quotes.map(row => row.id)])
      await verify(db, backup, false, sha)
      same(buildTestRecordMaintenancePlan(await inventory(db)), backup.marked, 'Responsible people or linked record set changed; review again')
      const installed = (await db.query('SELECT 1 FROM schema_migrations WHERE name=$1', [migration])).rowCount
      assert.equal(installed, 0, 'This bounded operation expects an uninstalled migration')
      await db.query(await readFile(path.resolve('db/migrations', migration), 'utf8'))
      await db.query('INSERT INTO schema_migrations(name) VALUES($1)', [migration])
      await mutate(db, backup, sha)
      await verify(db, backup, true, sha)
      await db.query(mode === '--rehearse' ? 'ROLLBACK' : 'COMMIT')
      const transactionElapsedMs = Date.now() - transactionStarted
      await independent(backup, mode === '--apply', sha)
      await save(mode === '--rehearse' ? `rehearsal-${Date.now()}.json` : 'applied.json', {
        at: new Date().toISOString(), backupSha256: sha, maintenanceScriptSha256, independentRollbackVerified: mode === '--rehearse',
        independentlyVerified: true, transactionElapsedMs, removedContracts: 9, marked: backup.marked, release: backup.release,
      })
      console.log(JSON.stringify({ [mode === '--rehearse' ? 'rehearsed' : 'applied']: true, independentVerification: true,
        transactionElapsedMs, removedContracts: 9, originalLaborAndArchivesPreserved: true, directory }))
    }
  }
} catch (error) {
  await db.query('ROLLBACK').catch(() => undefined)
  console.error(error instanceof Error ? error.message.slice(0, 1400) : 'Maintenance failed')
  process.exitCode = 1
} finally { await db.end() }
