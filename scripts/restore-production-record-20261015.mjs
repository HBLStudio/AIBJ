import '../shared/load-env.ts'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import process from 'node:process'
import console from 'node:console'
import pg from 'pg'
import { loadConfig } from '../shared/config.ts'
import { getBitableRecord } from '../api/src/feishu-base.ts'
import { enqueueProductionUpdate } from '../api/src/production-order-updates.ts'
import { insertNewQuoteFieldUpdate } from '../api/src/labor-outbox.ts'
import { insertLaborSaveRecord } from '../api/src/labor-save-records.ts'
import { insertContractSaveRecord } from '../api/src/contract-save-records.ts'
import { inferProductionWorkflowStatus } from '../shared/production-order-workflow.ts'
import { payloadFieldText } from '../api/src/new-quote-fields.ts'
import { personUnionId } from '../api/src/quote-store-records.ts'
import { RECOVERY as R, undoFields, assertCurrent, normalizeField, restoredLocalPayloads } from './production-day-recovery.mjs'

// Bounded maintenance task: this record, this actor's actions on this date only.
// Existing exports, messages and audit records remain as historical evidence.
const inputs = {
  history: ['outputs/record-reczz28Mtw3Yhnz9-history-20261022.json', '3ce4ea288d30add00ee25915d9b5686df269605328743d6d276d58824c7f177b'],
  linked: ['outputs/record-reczz28Mtw3Yhnz9-linked-history-20261022.json', 'e8365c66c8f06cf2aa5979bd0d801dea7357e65d1bf83dae6dffa480b6b88750'],
  before: ['outputs/record-reczz28Mtw3Yhnz9-full-before-20261022.json', '32e94583939050615f07592b8431905b9d63aa6e67df07730deb4e1b3e270b4c'],
  remote: ['outputs/record-reczz28Mtw3Yhnz9-remote-before-20261022.json', 'e04386ea69da2606b2fe8166d03297d376a135385a318c33fae175a799136b54'],
}
const evidence = Object.fromEntries(Object.entries(inputs).map(([key, [file, hash]]) => {
  const bytes = fs.readFileSync(file)
  assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), hash, `evidence_changed:${key}`)
  return [key, JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''))]
}))
const { before, remote } = evidence
const plan = {
  po: undoFields(evidence.history, remote.poFields.items, before.users, true),
  pq: undoFields(evidence.linked, remote.pqFields.items, before.users),
}
assert.equal(Object.keys(plan.po.patch).length, 11)
assert.equal(Object.keys(plan.pq.patch).length, 3)
assert.deepEqual([...plan.po.revisions].sort(), [90014, 90016, 90019, 90026, 90032, 90037, 90045])
assert.deepEqual([...plan.pq.revisions].sort(), [5281, 5283])
assert.equal(plan.po.patch.供应商, '向先生')
assert.equal(plan.pq.patch.确认工费状态, '报价处理')
assert.equal(plan.pq.patch.合同状态, null)
const restored = restoredLocalPayloads(before, remote, plan)
const nextWorkflow = inferProductionWorkflowStatus({
  createMethod: before.po[0].create_method, handlerUnionId: before.po[0].handler_union_id,
  orderType: before.po[0].order_type, cadResult: null, hasCadImages: true,
  supplier: plan.po.patch.供应商, quoterUnionId: restored.quoter.feishu_union_id,
  shipped: before.po[0].shipped, sampleResult: null, voidStatus: null,
})
assert.equal(nextWorkflow, '待确认CAD')
const options = process.argv.slice(2)
assert.ok(options.every(value => ['--apply', '--rehearse', '--verify', '--repair-auto'].includes(value)), 'unknown_option')
assert.ok(options.length <= 1, 'conflicting_modes')
const mode = options[0]?.slice(2) ?? 'dry-run'
const config = loadConfig()
assert.equal(config.FEISHU_PRODUCTION_ORDER_BASE_TOKEN, R.base)
assert.equal(config.FEISHU_PRODUCTION_ORDER_TABLE_ID, R.poTable)
assert.equal(config.FEISHU_LABOR_CONTRACT_BASE_TOKEN, R.base)
assert.equal(config.FEISHU_NEW_QUOTE_TABLE_ID, R.pqTable)
const db = new pg.Client({ connectionString: config.DATABASE_URL, statement_timeout: 20_000 })
const output = path.resolve('logs/recovery', R.batch, `${mode}-${Date.now()}`)
fs.mkdirSync(output, { recursive: true })
function save(name, value) {
  const fd = fs.openSync(path.join(output, name), 'wx')
  try { fs.writeFileSync(fd, JSON.stringify(value, null, 2) + '\n'); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
}
function sameRow(actual, expected) {
  assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected, `local_conflict:${expected.id}`)
}
async function loadRows(lock = false) {
  const suffix = lock ? ' FOR UPDATE' : ''
  const po = (await db.query(`SELECT * FROM production_orders WHERE id=$1${suffix}`, [R.poId])).rows[0]
  const pq = (await db.query(`SELECT * FROM production_quotes WHERE id=$1${suffix}`, [R.pqId])).rows[0]
  const labor = (await db.query(`SELECT * FROM labor_fee_confirmations WHERE id=$1${suffix}`, [before.labor[0].id])).rows[0]
  const contract = (await db.query(`SELECT * FROM supplier_contracts WHERE id=$1${suffix}`, [before.contracts[0].id])).rows[0]
  assert.ok(po && pq && labor && contract && [po, pq, labor, contract].every(row => !row.deleted_at), 'record_missing')
  return { po, pq, labor, contract }
}
async function remoteRows() {
  return {
    po: await getBitableRecord(config, R.base, R.poTable, R.poRecord),
    pq: await getBitableRecord(config, R.base, R.pqTable, R.pqRecord),
  }
}
function checkProtectedFields(current) {
  for (const kind of ['po', 'pq']) {
    for (const field of remote[`${kind}Fields`].items) {
      if ([20, 21, 1001, 1002, 1003, 1004, 1005].includes(field.type) || field.field_name in plan[kind].patch) continue
      assert.deepEqual(normalizeField(current[kind].fields[field.field_name], field, before.users),
        normalizeField(remote[kind].fields[field.field_name], field, before.users), `protected_field_changed:${kind}:${field.field_name}`)
    }
  }
}
async function verify(current, rows, { ignoreAi = false, writeReport = true } = {}) {
  for (const kind of ['po', 'pq']) {
    const expected = { ...plan[kind].patch }
    if (kind === 'po' && ignoreAi) delete expected.生产要求AI提醒
    assertCurrent(current[kind].fields, expected, remote[`${kind}Fields`].items, before.users)
  }
  checkProtectedFields(current)
  assert.equal(rows.po.workflow_status, nextWorkflow)
  assert.equal(rows.po.cad_result, null)
  assert.equal(rows.po.cad_confirmed_at, null)
  assert.equal(rows.po.payload.cadSubmittedAt, undefined)
  assert.notEqual(rows.po.payload.skipLaborConfirmation, true)
  for (const key of ['followerSku', 'followerRequirements', 'productionRequirements', 'supplier', 'quoterUnionId', 'purchaserUnionId']) {
    assert.deepEqual(rows.po.payload[key], restored.poPayload[key], `local_production_field:${key}`)
  }
  assert.equal(rows.pq.labor_status, '报价处理')
  assert.equal(rows.pq.contract_status, '未下发')
  assert.equal(rows.pq.supplier_name, '向先生')
  assert.equal(rows.pq.effective_quoter_union_id, restored.quoter.feishu_union_id)
  assert.equal(rows.pq.purchaser_union_id, restored.purchaser.feishu_union_id)
  assert.equal(rows.labor.status, '报价处理')
  assert.equal(rows.labor.owner_id, restored.quoter.id)
  assert.equal(rows.contract.status, '未下发')
  assert.equal(rows.contract.owner_id, restored.purchaser.id)
  assert.equal(rows.contract.supplier_name, '向先生')
  for (const fields of [current.pq.fields, rows.pq.payload.fields, rows.labor.snapshot.fields, rows.contract.payload.fields]) {
    assert.equal(personUnionId(fields.报价员), restored.quoter.feishu_union_id)
    assert.equal(personUnionId(fields.采购员), restored.purchaser.feishu_union_id)
    assert.equal(payloadFieldText(fields.生产要求), plan.po.patch['生产要求（跟单填写）'])
    assert.equal(payloadFieldText(fields.SKU), plan.po.patch['SKU(跟单提供)'])
    assert.deepEqual(normalizeField(fields.CAD图, { type: 17 }, []), plan.po.patch.CAD图)
    assert.equal(fields.合同导出时间 ?? null, null)
  }
  assert.equal(rows.labor.final_price, before.labor[0].final_price)
  assert.equal(rows.labor.final_plate_fee, before.labor[0].final_plate_fee)
  assert.equal(rows.contract.final_amount, before.contracts[0].final_amount)
  const jobs = (await db.query(`SELECT o.status,o.last_error FROM outbox_messages o WHERE o.idempotency_key=ANY($1::text[])`, [[`${R.batch}:po`, `${R.batch}:pq`, `${R.batch}:ai-reminder`]])).rows
  assert.ok(jobs.length >= 2)
  assert.ok(jobs.every(row => row.status === 'completed'), 'outbound_not_completed')
  const result = { batch: R.batch, verified: true, sourceFields: 11, linkedFields: 3, workflow: nextWorkflow, output }
  if (writeReport) {
    save('verified.json', { ...result, current, rows })
    console.log(JSON.stringify(result))
  }
}
await db.connect()
let advisory = false
try {
  const current = await remoteRows()
  if (mode === 'repair-auto') {
    const regenerated = '修改前：无数量相关内容，末尾标注：|GHN556-14K-45+5CM-1U改手链\n修改后：新增数量：1件/30件，无末尾|GHN556-14K-45+5CM-1U改手链标注'
    assert.equal(current.po.fields.生产要求AI提醒, regenerated, 'automatic_reminder_changed_again')
    await db.query('BEGIN')
    const rows = await loadRows(true)
    await verify(current, rows, { ignoreAi: true, writeReport: false })
    save('before.json', { current, rows, target: plan.po.patch.生产要求AI提醒 })
    await db.query(`INSERT INTO audit_logs(action,entity_type,entity_id,before_value,after_value,source) VALUES('production_order.restore_automatic_reminder','production_order',$1,$2,$3,'system')`, [R.poId,
      { 生产要求AI提醒: regenerated }, { 生产要求AI提醒: plan.po.patch.生产要求AI提醒, recoveryBatchId: R.batch, reason: '恢复过程中飞书AI工作流重新生成了提醒，按原历史值还原' }])
    await db.query("UPDATE production_orders SET sync_status='pending' WHERE id=$1", [R.poId])
    await enqueueProductionUpdate(db, R.poId, R.poRecord, { 生产要求AI提醒: plan.po.patch.生产要求AI提醒 }, `${R.batch}:ai-reminder`)
    await db.query('COMMIT')
    console.log(JSON.stringify({ mode, committed: true, field: '生产要求AI提醒', output }))
  } else if (mode === 'verify') {
    await db.query('BEGIN READ ONLY')
    await verify(current, await loadRows())
    await db.query('ROLLBACK')
  } else {
    for (const kind of ['po', 'pq']) assertCurrent(current[kind].fields, plan[kind].current, remote[`${kind}Fields`].items, before.users)
    checkProtectedFields(current)
    if (mode !== 'dry-run') {
      await db.query('SELECT pg_advisory_lock(hashtextextended($1,0))', [`new_quote:${R.base}:${R.pqTable}:${R.pqRecord}`])
      advisory = true
    }
    await db.query(mode === 'dry-run' ? 'BEGIN READ ONLY' : 'BEGIN')
    await db.query("SET LOCAL lock_timeout='5s'")
    const rows = await loadRows(mode !== 'dry-run')
    for (const [key, original] of [['po', before.po[0]], ['pq', before.pq[0]], ['labor', before.labor[0]], ['contract', before.contracts[0]]]) sameRow(rows[key], original)
    const ids = [R.poId, R.pqId, rows.labor.id, rows.contract.id]
    const later = await db.query('SELECT id FROM audit_logs WHERE entity_id=ANY($1::uuid[]) AND created_at >= $2', [ids, new Date('2026-10-15T09:00:00Z')])
    assert.equal(later.rowCount, 0, 'later_business_actions')
    const pending = await db.query(`SELECT id FROM outbox_messages WHERE (aggregate_id=ANY($1::uuid[]) OR payload->>'recordId'=ANY($2::text[])) AND status IN ('pending','running','retrying')`, [ids, [R.poRecord, R.pqRecord]])
    assert.equal(pending.rowCount, 0, 'existing_pending_outbound')
    save('before.json', { batch: R.batch, mode, preparedAt: new Date().toISOString(), inputs, rows, current, plan })
    if (mode === 'dry-run') {
      await db.query('ROLLBACK')
      console.log(JSON.stringify({ mode, ready: true, productionFields: Object.keys(plan.po.patch), linkedFields: plan.pq.patch, workflow: nextWorkflow, output }))
    } else {
      await db.query(`UPDATE production_orders SET payload=$2,cad_result=NULL,cad_confirmed_at=NULL,workflow_status=$3,sync_status='pending' WHERE id=$1`, [R.poId, restored.poPayload, nextWorkflow])
      await db.query(`UPDATE production_quotes SET payload=$2,status='报价处理',labor_status='报价处理',contract_status='未下发',primary_quoter_union_id=$3,effective_quoter_union_id=$3,purchaser_union_id=$4,supplier_name=$5,sync_status='pending',last_sync_error=NULL WHERE id=$1`, [R.pqId, restored.pqPayload, restored.quoter.feishu_union_id, restored.purchaser.feishu_union_id, '向先生'])
      await db.query(`UPDATE labor_fee_confirmations SET snapshot=$2,status='报价处理',owner_id=$3,version=version+1,sync_status='pending' WHERE id=$1`, [rows.labor.id, { ...rows.labor.snapshot, fields: restored.fields }, restored.quoter.id])
      await db.query(`UPDATE supplier_contracts SET payload=$2,status='未下发',supplier_name=$3,owner_id=$4,version=version+1,sync_status='pending' WHERE id=$1`, [rows.contract.id, { ...rows.contract.payload, fields: restored.fields }, '向先生', restored.purchaser.id])
      const next = await loadRows()
      const audits = []
      for (const [key, entityType] of [['po', 'production_order'], ['pq', 'production_quote'], ['labor', 'labor_fee_confirmation'], ['contract', 'supplier_contract']]) {
        const action = `${entityType}.restore_day_operations`
        const after = { ...next[key], recoveryBatchId: R.batch, revertedAuditIds: before.audit.map(item => item.id), reason: '用户明确要求回退黄彬琳在2026-10-15对本单的全部操作及其自动衍生变更' }
        const audit = await db.query(`INSERT INTO audit_logs(actor_id,action,entity_type,entity_id,before_value,after_value,source) VALUES(NULL,$1,$2,$3,$4,$5,'system') RETURNING id`, [action, entityType, rows[key].id, rows[key], after])
        audits.push(audit.rows[0].id)
        const saved = { fields: restored.fields, recoveryBatchId: R.batch, status: next[key].status }
        if (key === 'labor') await insertLaborSaveRecord(db, { laborId: rows.labor.id, actorId: null, action, beforeValue: rows.labor.snapshot, afterValue: saved })
        if (key === 'contract') await insertContractSaveRecord(db, { contractId: rows.contract.id, actorId: null, action, beforeValue: rows.contract.payload, afterValue: saved })
      }
      const notices = await db.query(`UPDATE notifications SET read_at=COALESCE(read_at,now()),title=title||'（已回退）',body=body||E'\n该操作已按用户要求回退（2026-10-22）。',dedupe_key=dedupe_key||$2 WHERE entity_id=$1 AND created_at >= '2026-10-14T16:00:00Z' AND created_at < '2026-10-15T16:00:00Z' RETURNING id`, [R.poId, `:reverted:${R.batch}`])
      assert.equal(notices.rowCount, 5)
      await enqueueProductionUpdate(db, R.poId, R.poRecord, plan.po.patch, `${R.batch}:po`)
      await insertNewQuoteFieldUpdate(db, { laborId: rows.labor.id, contractId: rows.contract.id, productionQuoteId: R.pqId, recordId: R.pqRecord, fields: plan.pq.patch, idempotencyKey: `${R.batch}:pq` })
      const check = await loadRows()
      assert.equal(check.po.workflow_status, nextWorkflow)
      assert.equal(check.po.payload.skipLaborConfirmation, undefined)
      assert.equal(check.labor.status, '报价处理')
      assert.equal(check.contract.status, '未下发')
      assert.equal(BigInt(check.labor.version), BigInt(rows.labor.version) + 1n)
      assert.equal(BigInt(check.contract.version), BigInt(rows.contract.version) + 1n)
      save('local-result.json', { batch: R.batch, mode, rows: check, audits, resolvedNotifications: notices.rows })
      await db.query(mode === 'apply' ? 'COMMIT' : 'ROLLBACK')
      console.log(JSON.stringify({ batch: R.batch, mode, committed: mode === 'apply', auditedRecords: audits.length, resolvedNotifications: notices.rowCount, output }))
    }
  }
} catch (error) {
  await db.query('ROLLBACK').catch(() => {})
  save('failure.json', { message: error.message, code: error.code, mode, at: new Date().toISOString() })
  throw error
} finally {
  if (advisory) await db.query('SELECT pg_advisory_unlock(hashtextextended($1,0))', [`new_quote:${R.base}:${R.pqTable}:${R.pqRecord}`]).catch(() => {})
  await db.end()
}
