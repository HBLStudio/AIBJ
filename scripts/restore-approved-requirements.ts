import '../shared/load-env.js'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { Client } from 'pg'
import { payloadFields, payloadFieldText } from '../api/src/new-quote-fields.js'
import { insertLaborSaveRecord } from '../api/src/labor-save-records.js'
import { assertRecoveryCurrent, recoverableRequirements, type RequirementEvidence } from './requirements-recovery-plan.js'

// This is a bounded, evidence-based local repair; it never updates Feishu or queues outbound jobs.
const batchId = 'approved-requirements-20261020'
const action = 'labor.requirements.restore'
const evidencePath = 'docs/生产要求历史核查明细-20261020.json'
const evidenceBytes = fs.readFileSync(evidencePath)
const evidenceSha256 = crypto.createHash('sha256').update(evidenceBytes).digest('hex')
if (evidenceSha256 !== 'a4cbc02f4731f714554e5c2fdbd84b82b27d1e80097018dd3f1f0a4273b1cf1b') throw new Error('recovery_evidence_changed')
const evidence = JSON.parse(evidenceBytes.toString('utf8')) as { rows: RequirementEvidence[] }
const plan = recoverableRequirements(evidence.rows)
const commit = process.argv.includes('--apply')
const rehearse = process.argv.includes('--rehearse')
const apply = commit || rehearse
const mode = commit ? 'apply' : rehearse ? 'rehearse-rollback' : 'dry-run'
if (commit && rehearse) throw new Error('conflicting_modes')
if (process.argv.some(arg => arg.startsWith('--') && !['--apply', '--rehearse'].includes(arg))) throw new Error('unknown_option')
if (plan.length !== 27) throw new Error(`unexpected_recovery_count:${plan.length}`)
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL_required')
const db = new Client({ connectionString: process.env.DATABASE_URL, statement_timeout: 30_000 })
const output = path.resolve('logs', `${batchId}-${mode}-${Date.now()}`)
fs.mkdirSync(output, { recursive: true })
const results: { recordId: string; status: string; before?: string | null; after?: string; auditId?: string; saveId?: string }[] = []
await db.connect()
try {
  await db.query(apply ? 'BEGIN' : 'BEGIN READ ONLY')
  await db.query("SET LOCAL lock_timeout = '5s'")
  if (apply) await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [batchId])
  const pending = []
  for (const item of plan) {
    const loaded = await db.query(`SELECT pq.id AS pq_id,pq.feishu_record_id,pq.payload,pq.labor_status,
      l.id,l.snapshot,l.version,l.deleted_at,l.final_price,l.final_plate_fee
      FROM labor_fee_confirmations l JOIN production_quotes pq ON pq.id=l.production_quote_id
      WHERE l.id=$1 ${apply ? 'FOR UPDATE OF pq,l' : ''}`, [item.labor_id])
    const row = loaded.rows[0]
    if (!row) throw new Error(`missing_recovery_record:${item.record_id}`)
    const previous = await db.query(`SELECT id FROM audit_logs WHERE entity_id=$1 AND action=$2
      AND after_value->>'recoveryBatchId'=$3`, [item.labor_id, action, batchId])
    const fields = payloadFields(row.payload)
    if (previous.rowCount) {
      if (payloadFieldText(fields.生产要求) !== item.baseline_value) throw new Error(`already_restored_then_changed:${item.record_id}`)
      results.push({ recordId: item.record_id, status: 'already_restored' })
      continue
    }
    const approval = await db.query(`SELECT created_at FROM audit_logs WHERE entity_id=$1
      AND action='labor.approve' ORDER BY created_at DESC LIMIT 1`, [item.labor_id])
    const baseline = await db.query(`SELECT after_value FROM labor_save_records
      WHERE id=$1 AND labor_fee_confirmation_id=$2 AND created_at <= $3`,
    [item.baseline_save_id, item.labor_id, item.approved_at])
    const manual = await db.query(`SELECT count(*)::int AS count FROM audit_logs WHERE entity_id=$1
      AND created_at > $2 AND action IN ('labor.fields.save','labor.fields.batch_save')
      AND (after_value->'fields' ? '生产要求' OR after_value ? 'productionRequirements')`, [item.labor_id, item.approved_at])
    const saves = await db.query(`SELECT count(*)::int AS count FROM labor_save_records
      WHERE labor_fee_confirmation_id=$1 AND created_at > $2 AND action='labor.fields.save'
      AND after_value->'fields' ? '生产要求'`, [item.labor_id, item.approved_at])
    assertRecoveryCurrent(item, {
      recordId: row.feishu_record_id, status: row.labor_status, requirement: fields.生产要求,
      approvedAt: approval.rows[0]?.created_at.toISOString() ?? null,
      baseline: baseline.rows[0]?.after_value?.fields?.生产要求,
      manualEdits: manual.rows[0].count + saves.rows[0].count, deleted: row.deleted_at !== null,
    })
    pending.push({ item, row, fields })
    results.push({ recordId: item.record_id, status: apply ? 'restored' : 'would_restore',
      before: payloadFieldText(fields.生产要求), after: item.baseline_value! })
  }
  // Flush a complete local rollback source before the first business write.
  const backup = JSON.stringify({ batchId, evidencePath, evidenceSha256,
    preparedAt: new Date().toISOString(), mode, rows: pending.map(({ item, row }) => ({ evidence: item, before: row })) }, null, 2)
  const fd = fs.openSync(path.join(output, 'before.json'), 'wx')
  try { fs.writeFileSync(fd, backup); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
  for (const { item, row, fields } of pending) {
    if (!apply) continue
    const nextFields = { ...fields, 生产要求: item.baseline_value }
    const nextPayload = { ...row.payload, fields: nextFields }
    const snapshot = { ...row.snapshot, fields: { ...payloadFields(row.snapshot), 生产要求: item.baseline_value } }
    await db.query('UPDATE production_quotes SET payload=$2 WHERE id=$1', [row.pq_id, nextPayload])
    await db.query('UPDATE labor_fee_confirmations SET snapshot=$2,version=version+1 WHERE id=$1', [row.id, snapshot])
    const beforeValue = { fields: { 生产要求: fields.生产要求 }, recoveryBatchId: batchId, version: row.version }
    const afterValue = { fields: { 生产要求: item.baseline_value }, recoveryBatchId: batchId,
      evidencePath, baselineSaveId: item.baseline_save_id, approvedAt: item.approved_at, reason: '恢复审核后同步覆盖的生产要求，用户明确授权' }
    const auditId = crypto.randomUUID()
    await db.query(`INSERT INTO audit_logs(id,actor_id,action,entity_type,entity_id,before_value,after_value,source)
      VALUES($1,NULL,$2,'labor_fee_confirmation',$3,$4,$5,'system')`, [auditId, action, row.id, beforeValue, afterValue])
    const saveId = await insertLaborSaveRecord(db, { laborId: row.id, actorId: null, action,
      beforeValue: { ...beforeValue, fields }, afterValue: { ...afterValue, fields: nextFields } })
    Object.assign(results.find(result => result.recordId === item.record_id)!, { auditId, saveId })
  }
  for (const { item, row, fields } of pending) {
    if (!apply) continue
    const check = await db.query(`SELECT pq.payload,l.snapshot,l.version,l.final_price,l.final_plate_fee,pq.labor_status
      FROM labor_fee_confirmations l JOIN production_quotes pq ON pq.id=l.production_quote_id WHERE l.id=$1`, [row.id])
    const actual = check.rows[0]
    const expectedFields = { ...fields, 生产要求: item.baseline_value }
    const strip = (value: unknown) => { const copy = { ...payloadFields(value) }; delete copy.生产要求; return copy }
    if (payloadFieldText(payloadFields(actual.payload).生产要求) !== item.baseline_value
      || payloadFieldText(payloadFields(actual.snapshot).生产要求) !== item.baseline_value
      || JSON.stringify(strip(actual.payload)) !== JSON.stringify(strip(row.payload))
      || JSON.stringify(strip(actual.snapshot)) !== JSON.stringify(strip(row.snapshot))
      || BigInt(actual.version) !== BigInt(row.version) + 1n || actual.labor_status !== '审核通过'
      || actual.final_price !== row.final_price || actual.final_plate_fee !== row.final_plate_fee
      || Object.keys(expectedFields).length !== Object.keys(payloadFields(actual.payload)).length) {
      throw new Error(`recovery_verification_failed:${item.record_id}`)
    }
  }
  await db.query(commit ? 'COMMIT' : 'ROLLBACK')
  if (rehearse) results.forEach(result => { if (result.status === 'restored') result.status = 'verified_then_rolled_back' })
  const report = { batchId, mode, completedAt: new Date().toISOString(),
    restored: results.filter(r => r.status === 'restored').length,
    alreadyRestored: results.filter(r => r.status === 'already_restored').length, results }
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify({ ...report, results: undefined, output }))
} catch (error) {
  await db.query('ROLLBACK').catch(() => {})
  throw error
} finally { await db.end() }
