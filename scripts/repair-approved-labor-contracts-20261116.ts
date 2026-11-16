import '../shared/load-env.js'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { Client } from 'pg'
import { insertContractSaveRecord } from '../api/src/contract-save-records.js'
import { approvedContractRepairPeople, approvedContractRepairTargets, assertApprovedContractRepairTargets,
  type ApprovedContractRepairRow, type RepairJsonRow } from './approved-labor-contract-repair.js'

const batchId = 'approved-labor-contracts-20261116-v1'
const action = 'contract.legacy_approval_repair'
const mode = process.argv[2]
assert.ok(process.argv.length === 3 && ['--dry-run', '--rehearse', '--apply', '--verify'].includes(mode!))
assert.ok(process.env.DATABASE_URL, 'DATABASE_URL is required')
const directory = path.resolve(process.env.AIBJ_TEST_MODE === '1'
  ? assertTestDirectory() : `data/maintenance/${batchId}`)
function assertTestDirectory() {
  assert.ok(process.env.AIBJ_REPAIR_TEST_DIRECTORY, '测试必须指定独立输出目录')
  const database = new URL(process.env.DATABASE_URL!)
  assert.ok(['127.0.0.1', 'localhost'].includes(database.hostname) && /test/i.test(database.pathname))
  return process.env.AIBJ_REPAIR_TEST_DIRECTORY
}
const beforeFile = path.join(directory, 'before.json')
const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
const programSha256 = sha(Buffer.concat([
  fs.readFileSync(new URL(import.meta.url)),
  fs.readFileSync(new URL('./approved-labor-contract-repair.ts', import.meta.url)),
  fs.readFileSync(new URL('../api/src/contract-save-records.ts', import.meta.url)),
  fs.readFileSync(new URL('../shared/test-records.ts', import.meta.url)),
]))
const options = { connectionString: process.env.DATABASE_URL, application_name: batchId, connectionTimeoutMillis: 5000, statement_timeout: 20000 }
type Snapshot = { rows: ApprovedContractRepairRow[]; related: Record<string, RepairJsonRow[]> }
type Backup = Snapshot & { batchId: string; at: string; programSha256: string; database: RepairJsonRow; release: unknown }
const ids = approvedContractRepairTargets.map(row => row.businessId)
const readJson = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'))
function durable(file: string, value: unknown) {
  const fd = fs.openSync(file, 'wx')
  try { fs.writeFileSync(fd, JSON.stringify(value, null, 2)); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
}
async function jsonRows(client: Client, table: string, where: string, values: unknown[]) {
  assert.match(table, /^[a-z_]+$/)
  return (await client.query<{ row: RepairJsonRow }>(
    `SELECT to_jsonb(r) AS row FROM ${table} r WHERE ${where} ORDER BY to_jsonb(r)::text`, values)).rows.map(row => row.row)
}
async function snapshot(client: Client): Promise<Snapshot> {
  const rows = (await client.query<ApprovedContractRepairRow>(`
    SELECT b.business_id AS "businessId", to_jsonb(l) AS labor, to_jsonb(pq) AS production,
           COALESCE((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM supplier_contracts c
                     WHERE c.production_quote_id = pq.id), '[]'::jsonb) AS contracts,
           to_jsonb(purchaser) AS purchaser, to_jsonb(quoter) AS quoter
      FROM business_record_ids b JOIN labor_fee_confirmations l ON l.id = b.record_id
      JOIN production_quotes pq ON pq.id = l.production_quote_id
      LEFT JOIN users purchaser ON purchaser.feishu_union_id = pq.purchaser_union_id
      LEFT JOIN users quoter ON quoter.feishu_union_id = pq.effective_quoter_union_id
     WHERE b.module = 'labor' AND b.business_id = ANY($1::text[]) ORDER BY b.business_id`, [ids])).rows
  const laborIds = rows.map(row => row.labor.id)
  const quoteIds = rows.map(row => row.production.id)
  const commentRows = await jsonRows(client, 'labor_comments', 'r.labor_fee_confirmation_id = ANY($1::uuid[])', [laborIds])
  const related: Snapshot['related'] = {
    details: await jsonRows(client, 'labor_detail_sets', 'r.labor_fee_confirmation_id = ANY($1::uuid[])', [laborIds]),
    laborSaves: await jsonRows(client, 'labor_save_records', 'r.labor_fee_confirmation_id = ANY($1::uuid[])', [laborIds]),
    comments: commentRows,
    commentAttachments: await jsonRows(client, 'labor_comment_attachments', 'r.comment_id = ANY($1::uuid[])', [commentRows.map(row => row.id)]),
    audit: await jsonRows(client, 'audit_logs', 'r.entity_id = ANY($1::uuid[])', [[...laborIds, ...quoteIds]]),
    laborNumbers: await jsonRows(client, 'business_record_ids', "r.module = 'labor' AND r.record_id = ANY($1::uuid[])", [laborIds]),
    roster: await jsonRows(client, 'reference_records', "r.category = '供应商花名册' AND r.deleted_at IS NULL AND BTRIM(r.payload #>> '{fields,供应商名称}') = '自营黄铜'", []),
  }
  return { rows, related }
}
function unchanged(current: Snapshot, before: Snapshot) {
  assert.deepEqual(current.related, before.related, '关联历史、明细或供应商花名册已变化')
  assert.deepEqual(current.rows.map(row => ({ ...row, contracts: [] })),
    before.rows.map(row => ({ ...row, contracts: [] })), '原工费、来源或负责人已变化')
}
async function lockTargets(client: Client, before: Backup) {
  // Roster propagation takes its roster lock before business locks; use the same order.
  await client.query(`SELECT id FROM reference_records WHERE category = '供应商花名册'
    AND deleted_at IS NULL AND BTRIM(payload #>> '{fields,供应商名称}') = '自营黄铜' ORDER BY id FOR SHARE`)
  await client.query('SELECT id FROM users WHERE feishu_union_id = ANY($1::text[]) ORDER BY id FOR SHARE',
    [[approvedContractRepairPeople.purchaser, approvedContractRepairPeople.quoter]])
  const productionIds = before.rows.map(row => row.production.id)
  await client.query('SELECT id FROM production_quotes WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [productionIds])
  await client.query('SELECT id FROM labor_fee_confirmations WHERE production_quote_id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [productionIds])
  await client.query('SELECT id FROM supplier_contracts WHERE production_quote_id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [productionIds])
  const current = await snapshot(client)
  assert.deepEqual(current, { rows: before.rows, related: before.related }, '锁定后资料与备份不一致，已停止')
  assertApprovedContractRepairTargets(current.rows)
}
async function verify(client: Client, backup: Backup, applied: boolean, backupSha256: string) {
  const current = await snapshot(client)
  unchanged(current, backup)
  for (const row of current.rows) {
    if (!applied) { assert.equal(row.contracts.length, 0, '回滚后仍存在合同'); continue }
    assert.equal(row.contracts.length, 1)
    const contract = row.contracts[0]!
    assert.equal(contract.deleted_at, null)
    assert.equal(contract.status, '未下发')
    assert.equal(contract.version, 1)
    assert.equal(contract.production_quote_id, row.production.id)
    assert.equal(contract.supplier_name, row.production.supplier_name)
    assert.equal(contract.owner_id, row.purchaser!.id)
    assert.equal(contract.final_amount, row.labor.final_amount)
    assert.deepEqual(contract.payload, row.production.payload, '合同当前资料与准确来源不一致')
    assert.equal(contract.sync_status, 'synced')
    const audits = await client.query(`SELECT before_value, after_value, actor_id FROM audit_logs
      WHERE entity_type = 'supplier_contract' AND entity_id = $1 AND action = $2`, [contract.id, action])
    assert.equal(audits.rowCount, 1)
    assert.equal(audits.rows[0].actor_id, null)
    assert.equal(audits.rows[0].after_value.batchId, batchId)
    assert.equal(audits.rows[0].after_value.backupSha256, backupSha256)
    const saves = await client.query(`SELECT version, before_value, after_value, actor_id FROM contract_save_records
      WHERE supplier_contract_id = $1`, [contract.id])
    assert.equal(saves.rowCount, 1)
    assert.equal(Number(saves.rows[0].version), 1)
    assert.equal(saves.rows[0].actor_id, null)
    assert.deepEqual(saves.rows[0].after_value, audits.rows[0].after_value)
    const number = await client.query(`SELECT business_id FROM business_record_ids WHERE module = 'contract' AND record_id = $1`, [contract.id])
    assert.equal(number.rowCount, 1)
    assert.match(number.rows[0].business_id, /^HT\d{12}$/)
    const exports = await client.query('SELECT id FROM contract_export_items WHERE contract_id = $1', [contract.id])
    assert.equal(exports.rowCount, 0)
  }
  const batchAudit = await client.query(`SELECT entity_id FROM audit_logs WHERE action = $1 AND after_value->>'batchId' = $2`, [action, batchId])
  assert.equal(batchAudit.rowCount, applied ? 6 : 0, '批次写入范围异常')
}
async function independent(backup: Backup, applied: boolean, backupSha256: string) {
  const client = new Client({ ...options, application_name: `${batchId}-independent` })
  try {
    await client.connect()
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    await verify(client, backup, applied, backupSha256)
    await client.query('ROLLBACK')
  } finally { await client.end() }
}
const client = new Client(options)
let committing = false
let committed = false
try {
  fs.mkdirSync(directory, { recursive: true })
  await client.connect()
  if (mode === '--dry-run') {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const data = await snapshot(client)
    assertApprovedContractRepairTargets(data.rows)
    const database = (await client.query('SELECT current_database() AS name, inet_server_addr()::text AS address, inet_server_port() AS port')).rows[0]
    await client.query('ROLLBACK')
    if (fs.existsSync(beforeFile)) {
      const previous = readJson(beforeFile) as Backup
      assert.equal(previous.programSha256, programSha256, '维护程序变化，请建立新批次备份')
      assert.deepEqual({ rows: previous.rows, related: previous.related }, data, '资料已变化，不能复用旧备份')
    } else durable(beforeFile, { batchId, at: new Date().toISOString(), programSha256, database,
      release: readJson('deploy/state.json'), ...data })
    console.log(JSON.stringify({ mode, targets: data.rows.length, backupSha256: sha(fs.readFileSync(beforeFile)), directory, writes: 0 }))
  } else {
    const backup = readJson(beforeFile) as Backup
    const backupSha256 = sha(fs.readFileSync(beforeFile))
    assert.equal(backup.batchId, batchId)
    assert.equal(backup.programSha256, programSha256, '维护程序变化，禁止复用旧演练')
    const db = (await client.query('SELECT current_database() AS name, inet_server_addr()::text AS address, inet_server_port() AS port')).rows[0]
    assert.deepEqual(db, backup.database, '连接数据库与备份不一致')
    if (mode === '--verify') {
      await client.query('BEGIN READ ONLY')
      await client.query("SET LOCAL lock_timeout = '5s'")
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [batchId])
      await client.query('COMMIT')
      await independent(backup, true, backupSha256)
      committed = true
    }
    else {
      assert.ok(!fs.existsSync(path.join(directory, 'commit-intent.json')), '存在提交意图，先用 --verify 核对；禁止自动重放')
      if (mode === '--apply') {
        const rehearsal = readJson(path.join(directory, 'rehearsal.json'))
        assert.equal(rehearsal.backupSha256, backupSha256)
        assert.equal(rehearsal.programSha256, programSha256)
        assert.equal(rehearsal.rolledBack, true)
        assert.equal(rehearsal.independentVerified, true)
      }
      await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE')
      await client.query("SET LOCAL lock_timeout = '5s'")
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [batchId])
      await lockTargets(client, backup)
      const created = []
      for (const row of backup.rows) {
        const result = await client.query(`INSERT INTO supplier_contracts
          (production_quote_id, status, supplier_name, owner_id, final_amount, payload, sync_status)
          VALUES ($1, '未下发', $2, $3, $4, $5, 'synced') RETURNING id`,
        [row.production.id, row.production.supplier_name, row.purchaser!.id, row.labor.final_amount, row.production.payload])
        assert.equal(result.rowCount, 1, '合同补建被保护规则拒绝')
        const contractId = result.rows[0].id
        const beforeValue = { contract: null, laborId: row.labor.id, productionQuoteId: row.production.id }
        const afterValue = { batchId, backupSha256, contractId, businessId: row.businessId,
          productionQuoteId: row.production.id, laborId: row.labor.id, status: '未下发',
          reason: '用户授权补齐六条已审核旧工费的缺失合同，保留原审核和确认金额，不代下发或导出' }
        await client.query(`INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, before_value, after_value, source)
          VALUES ($1, NULL, $2, 'supplier_contract', $3, $4, $5, 'maintenance')`,
        [randomUUID(), action, contractId, beforeValue, afterValue])
        await insertContractSaveRecord(client, { contractId, actorId: null, action, beforeValue, afterValue })
        created.push({ businessId: row.businessId, contractId })
      }
      await verify(client, backup, true, backupSha256)
      if (mode === '--rehearse') {
        await client.query('ROLLBACK')
        await independent(backup, false, backupSha256)
        const report = { at: new Date().toISOString(), backupSha256, programSha256, rolledBack: true, independentVerified: true, created: 6 }
        const rehearsalPath = path.join(directory, 'rehearsal.json')
        assert.ok(!fs.existsSync(rehearsalPath), '本备份已有演练凭据')
        durable(rehearsalPath, report)
      } else {
        durable(path.join(directory, 'commit-intent.json'), { at: new Date().toISOString(), backupSha256, programSha256, created })
        committing = true
        await client.query('COMMIT')
        committed = true
        await independent(backup, true, backupSha256)
        durable(path.join(directory, 'applied.json'), { at: new Date().toISOString(), backupSha256, programSha256, created, committed: true, independentlyVerified: true })
      }
    }
    console.log(JSON.stringify({ mode, verified: true, independent: true, committed, directory, backupSha256 }))
  }
} catch (error) {
  if (!committing) await client.query('ROLLBACK').catch(() => undefined)
  const unresolvedCommit = committing || fs.existsSync(path.join(directory, 'commit-intent.json'))
  console.error(JSON.stringify({ mode, committed, commitOutcome: committed ? '已提交，请保留现场核对' : unresolvedCommit ? '提交结果待核对，禁止自动重放' : '未提交', error: error instanceof Error ? error.message : String(error) }))
  process.exitCode = 1
} finally { await client.end() }
