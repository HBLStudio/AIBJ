import '../shared/load-env.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { Client } from 'pg'
import { planLegacyFinalPrice } from './legacy-labor-final-price-repair-plan.js'
import { contractStatusAfterFinalAmountChange } from '../shared/labor-actions.js'
import { insertLaborSaveRecord } from '../api/src/labor-save-records.js'
import { insertContractSaveRecord } from '../api/src/contract-save-records.js'

// Bounded repair authorized on 2026-11-12. Never writes the old system or sends messages.
const batchId = 'legacy-labor-final-price-20261112-v1'
const action = 'labor.legacy_final_price.restore'
const args = process.argv.slice(2)
assert.ok(args.length === 1 && ['--rehearse', '--apply', '--verify'].includes(args[0]!))
const mode = args[0]!.slice(2)
const directory = path.resolve('outputs', batchId)
fs.mkdirSync(directory, { recursive: true })
const readJson = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'))
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, canonical(v)])) : value
const same = (a: unknown, b: unknown, label: string) => assert.deepEqual(canonical(a), canonical(b), label)
const strip = (row: Record<string, unknown>, keys: string[]) => Object.fromEntries(Object.entries(row).filter(([k]) => !keys.includes(k)))
const number = (value: unknown) => value == null ? null : Number(value)
const inventory = readJson('.tmp/inspect-legacy-final-source-20261112.json')
const live = readJson('.tmp/legacy-final-live-source-20261112.json')
assert.equal(inventory.local.length, 604)
const source = new Map<string, { record_id: string; fields: Record<string, unknown> }>()
for (const record of live.records) {
  assert.ok(!source.has(record.record_id), 'duplicate_source')
  source.set(record.record_id, record)
}
const rows = inventory.local.map((row: any) => ({ ...row, plan: planLegacyFinalPrice({
  legacyId: row.labor.legacy_labor_id, currentPrice: row.labor.final_price,
  source: source.get(row.labor.legacy_labor_id), history: [...row.saves ?? [], ...row.audits ?? []],
}) }))
const repairs = rows.filter((row: any) => row.plan.kind === 'repair')
const preserved = rows.filter((row: any) => row.plan.kind === 'preserve_manual')
assert.equal(repairs.length, 19)
assert.equal(preserved.length, 11)
assert.equal(repairs.reduce((n: number, row: any) => n + (row.contracts?.length ?? 0), 0), 15)
for (const row of repairs) {
  assert.equal(row.plan.target, null)
  assert.equal(row.production.payload?.source?.origin, 'legacy_labor_import')
  assert.ok(!row.production.feishu_record_id && !row.labor.feishu_record_id)
  assert.equal(number(row.labor.final_amount), row.plan.current)
  assert.equal(number(row.production.final_amount), row.plan.current)
  assert.equal(row.production.payload.fields.工费, null)
  for (const contract of row.contracts ?? []) {
    assert.equal(number(contract.final_amount), row.plan.current)
    assert.ok(!contract.feishu_record_id)
    assert.equal(contract.status, row.production.contract_status)
  }
}

const backupPath = path.join(directory, 'before.json')
const evidence = { batchId, inventory, live, plan: rows.map((row: any) => ({ id: row.labor.id, legacyId: row.labor.legacy_labor_id, ...row.plan })) }
if (!fs.existsSync(backupPath)) {
  assert.notEqual(mode, 'verify', 'backup_missing')
  const fd = fs.openSync(backupPath, 'wx')
  try { fs.writeFileSync(fd, JSON.stringify(evidence, null, 2)); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
} else {
  const previous = readJson(backupPath)
  same(previous.inventory, inventory, 'backup_inventory_mismatch')
  // Live refresh time can differ; all imported source confirmation values must still match.
  const oldSource = new Map<string, any>(previous.live.records.map((r: any) => [r.record_id, r]))
  for (const row of rows) same(source.get(row.labor.legacy_labor_id)?.fields['确认工费报价快照'], oldSource.get(row.labor.legacy_labor_id)?.fields['确认工费报价快照'], 'source_changed_since_backup')
}
const backupSha256 = createHash('sha256').update(fs.readFileSync(backupPath)).digest('hex')
const client = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000, application_name: batchId })
const results: any[] = []
async function load(laborId: string, lock = false) {
  const relation = (await client.query(`SELECT l.production_quote_id FROM labor_fee_confirmations l WHERE l.id=$1`, [laborId])).rows[0]
  assert.ok(relation)
  // Same lock order as the regular save path: production quote, labor, then contract.
  if (lock) {
    await client.query('SELECT id FROM production_quotes WHERE id=$1 FOR UPDATE', [relation.production_quote_id])
    await client.query('SELECT id FROM labor_fee_confirmations WHERE id=$1 FOR UPDATE', [laborId])
    await client.query('SELECT id FROM supplier_contracts WHERE production_quote_id=$1 AND deleted_at IS NULL ORDER BY id FOR UPDATE', [relation.production_quote_id])
  }
  const row = (await client.query(`SELECT to_jsonb(l) AS labor,to_jsonb(pq) AS production,
    (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM supplier_contracts c WHERE c.production_quote_id=pq.id AND c.deleted_at IS NULL) AS contracts
    FROM labor_fee_confirmations l JOIN production_quotes pq ON pq.id=l.production_quote_id WHERE l.id=$1`, [laborId])).rows[0]
  assert.ok(row)
  return row
}
async function verify() {
  const currentIds = (await client.query(`SELECT l.id FROM labor_fee_confirmations l JOIN production_quotes pq ON pq.id=l.production_quote_id
    WHERE l.legacy_labor_id IS NOT NULL AND l.deleted_at IS NULL AND pq.deleted_at IS NULL ORDER BY l.id`)).rows.map(r => r.id)
  same(currentIds, rows.map((r: any) => r.labor.id).sort(), 'legacy_scope_changed')
  for (const before of rows) {
    const current = await load(before.labor.id)
    if (before.plan.kind !== 'repair') {
      same(current.labor, before.labor, 'unaffected_labor_changed')
      same(current.production, before.production, 'unaffected_production_changed')
      same(current.contracts, before.contracts, 'unaffected_contract_changed')
      continue
    }
    assert.equal(current.labor.final_price, null)
    assert.equal(current.labor.final_amount, null)
    assert.equal(current.production.final_amount, null)
    assert.equal(Number(current.labor.version), Number(before.labor.version) + 1)
    same(strip(current.labor, ['final_price', 'final_amount', 'version', 'updated_at']), strip(before.labor, ['final_price', 'final_amount', 'version', 'updated_at']), 'unrelated_labor_field_changed')
    const expectedStatus = contractStatusAfterFinalAmountChange(before.production.contract_status,
      { finalPrice: before.labor.final_price, finalPlateFee: before.labor.final_plate_fee },
      { finalPrice: null, finalPlateFee: before.labor.final_plate_fee })
    assert.equal(current.production.contract_status, expectedStatus)
    const payload = structuredClone(before.production.payload)
    if (expectedStatus !== before.production.contract_status) payload.fields.合同状态 = expectedStatus
    same(current.production.payload, payload, 'unexpected_payload_change')
    same(strip(current.production, ['final_amount', 'contract_status', 'payload', 'updated_at']), strip(before.production, ['final_amount', 'contract_status', 'payload', 'updated_at']), 'unrelated_production_field_changed')
    assert.equal(current.contracts?.length ?? 0, before.contracts?.length ?? 0)
    for (const contract of current.contracts ?? []) {
      const original = before.contracts.find((c: any) => c.id === contract.id)
      assert.equal(contract.final_amount, null)
      assert.equal(contract.status, expectedStatus)
      assert.equal(Number(contract.version), Number(original.version) + 1)
      same(strip(contract, ['final_amount', 'status', 'version', 'updated_at']), strip(original, ['final_amount', 'status', 'version', 'updated_at']), 'unrelated_contract_field_changed')
    }
    const audits = (await client.query("SELECT count(*)::int AS n FROM audit_logs WHERE entity_id=$1 AND action=$2 AND after_value->>'batchId'=$3", [before.labor.id, action, batchId])).rows[0].n
    const saves = (await client.query("SELECT count(*)::int AS n FROM labor_save_records WHERE labor_fee_confirmation_id=$1 AND action=$2 AND after_value->>'batchId'=$3", [before.labor.id, action, batchId])).rows[0].n
    assert.equal(audits, 1); assert.equal(saves, 1)
    for (const contract of current.contracts ?? []) {
      const saved = (await client.query("SELECT count(*)::int AS n FROM contract_save_records WHERE supplier_contract_id=$1 AND action=$2 AND after_value->>'batchId'=$3", [contract.id, action, batchId])).rows[0].n
      assert.equal(saved, 1)
    }
  }
}

try {
  await client.connect()
  await client.query(mode === 'verify' ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN ISOLATION LEVEL REPEATABLE READ')
  await client.query("SET LOCAL lock_timeout='5s'")
  await client.query("SET LOCAL statement_timeout='20s'")
  if (mode !== 'verify') {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [batchId])
    const existing = (await client.query("SELECT count(*)::int AS n FROM audit_logs WHERE action=$1 AND after_value->>'batchId'=$2", [action, batchId])).rows[0].n
    assert.equal(existing, 0, 'batch_already_applied_use_verify')
    for (const row of repairs) {
      const current = await load(row.labor.id, true)
      same(current.labor, row.labor, 'labor_changed_since_scan')
      same(current.production, row.production, 'production_changed_since_scan')
      same(current.contracts, row.contracts, 'contract_changed_since_scan')
      const history = (await client.query(`SELECT action,before_value,after_value FROM labor_save_records WHERE labor_fee_confirmation_id=$1
        UNION ALL SELECT action,before_value,after_value FROM audit_logs WHERE entity_id=$1`, [row.labor.id])).rows
      assert.equal(planLegacyFinalPrice({legacyId:row.labor.legacy_labor_id,currentPrice:row.labor.final_price,source:source.get(row.labor.legacy_labor_id),history}).kind, 'repair', 'price_history_changed')
    }
    for (const row of repairs) {
      const nextStatus = contractStatusAfterFinalAmountChange(row.production.contract_status,
        { finalPrice: row.labor.final_price, finalPlateFee: row.labor.final_plate_fee }, { finalPrice: null, finalPlateFee: row.labor.final_plate_fee })
      const payload = structuredClone(row.production.payload)
      if (nextStatus !== row.production.contract_status) payload.fields.合同状态 = nextStatus
      await client.query('UPDATE production_quotes SET final_amount=NULL,contract_status=$2,payload=$3 WHERE id=$1', [row.production.id, nextStatus, payload])
      await client.query('UPDATE labor_fee_confirmations SET final_price=NULL,final_amount=NULL,version=version+1 WHERE id=$1', [row.labor.id])
      const beforeValue = { confirmation: { 最终价格: row.labor.final_price, 最终版费: row.labor.final_plate_fee }, version: row.labor.version, contractStatus: row.production.contract_status }
      const afterValue = { batchId, confirmation: { 最终价格: null, 最终版费: row.labor.final_plate_fee }, version: Number(row.labor.version) + 1, contractStatus: nextStatus,
        legacyRecordId: row.labor.legacy_labor_id, sourceFetchedAt: live.at, backupSha256, sourceSha256: digest(source.get(row.labor.legacy_labor_id)),
        reason: '用户明确要求更正已导入历史金额；只取旧确认工费详情最终价格，旧确认值为空，不用普通工费补值；保留后续人工改价。' }
      await client.query("INSERT INTO audit_logs(id,actor_id,action,entity_type,entity_id,before_value,after_value,source) VALUES($1,NULL,$2,'labor_fee_confirmation',$3,$4,$5,'maintenance')", [randomUUID(), action, row.labor.id, beforeValue, afterValue])
      await insertLaborSaveRecord(client, {laborId:row.labor.id,actorId:null,action,beforeValue,afterValue})
      for (const contract of row.contracts ?? []) {
        await client.query('UPDATE supplier_contracts SET final_amount=NULL,status=$2,version=version+1 WHERE id=$1', [contract.id,nextStatus])
        await insertContractSaveRecord(client, {contractId:contract.id,actorId:null,action,beforeValue:{finalAmount:contract.final_amount,status:contract.status,version:contract.version},afterValue:{batchId,finalAmount:null,status:nextStatus,version:Number(contract.version)+1,backupSha256}})
        await client.query("INSERT INTO audit_logs(id,actor_id,action,entity_type,entity_id,before_value,after_value,source) VALUES($1,NULL,$2,'supplier_contract',$3,$4,$5,'maintenance')", [randomUUID(),action,contract.id,{finalAmount:contract.final_amount,status:contract.status},{batchId,finalAmount:null,status:nextStatus,backupSha256}])
      }
      await client.query('SELECT pg_notify($1,$2)', ['aibj_quote_updated',JSON.stringify({recordId:row.production.id,localId:row.production.id,tableId:row.production.source_table_id,action:'updated'})])
      results.push({businessId:row.business_id,sku:row.production.payload.fields.SKU,before:row.plan.current,after:null,contracts:row.contracts?.length??0})
    }
  }
  await verify()
  await client.query(mode === 'apply' ? 'COMMIT' : 'ROLLBACK')
  const report = {batchId,mode,at:new Date().toISOString(),backupPath,backupSha256,total:rows.length,repaired:repairs.length,contracts:15,preservedManual:preserved.length,unchanged:rows.length-repairs.length-preserved.length,results,
    preserved:preserved.map((r:any)=>({businessId:r.business_id,sku:r.production.payload.fields.SKU,current:r.plan.current,oldConfirmed:r.plan.target})),verified:true}
  fs.writeFileSync(path.join(directory, `${mode}.json`),JSON.stringify(report,null,2))
  console.log(JSON.stringify({...report,results:undefined,preserved:undefined},null,2))
} catch(error) {
  await client.query('ROLLBACK').catch(()=>undefined)
  throw error
} finally { await client.end() }
