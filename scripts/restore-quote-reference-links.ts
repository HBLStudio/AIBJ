import '../shared/load-env.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { Client } from 'pg'
import { calculateQuoteCost } from '../shared/quote-calculation.js'
import { planQuoteReferenceRecovery, type RecoveryCalculation, type RecoveryRow } from '../shared/quote-reference-recovery.js'
import { hydrateStoredRows, loadQuoteDetailRows } from '../api/src/quote-details.js'
import { allowedRowsForQuote } from '../api/src/quote-detail-rows.js'
import { insertQuoteSaveRecord } from '../api/src/quote-save-records.js'

type Calculation = RecoveryCalculation & { id: string; quote_id: string; result_amount: string; rule_version: string; inputs: { inputs: { rows: RecoveryRow[]; fields: Record<string, unknown>; material: string }; [key: string]: unknown } }
type Quote = { id: string; business_id: string; version: string; final_amount: string | null; status: string; feishu_record_id: string | null; payload: { fields: Record<string, unknown> }; detail_rows: RecoveryRow[] | null; detail_version: string | null }
const apply = process.argv.includes('--apply')
const batchId = 'quote-reference-links-20261106-v1'
const directory = path.resolve('.tmp', batchId)
fs.mkdirSync(directory, { recursive: true })
const reportPath = path.join(directory, `${apply ? 'apply' : 'dry-run'}-report.json`)
if (fs.existsSync(reportPath)) fs.copyFileSync(reportPath, path.join(directory, `${apply ? 'apply' : 'dry-run'}-report-${Date.now()}.json`))
const client = new Client({ connectionString: process.env.DATABASE_URL })
const report: { batchId: string; mode: string; scannedQuotes: number; plannedQuotes: number; plannedRows: number; completed: Array<Record<string, unknown>>; skipped: Array<Record<string, unknown>> } = {
  batchId, mode: apply ? 'apply' : 'dry_run', scannedQuotes: 0, plannedQuotes: 0, plannedRows: 0, completed: [], skipped: [],
}
const saveReport = () => fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n')
const businessValues = (row: RecoveryRow) => Object.fromEntries(Object.entries(row).filter(([key]) => !['sourceType', 'referenceBusinessId', 'referenceCategory', 'referenceSnapshot'].includes(key)))
await client.connect()
try {
  await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
  const quotes = (await client.query<Quote>(`WITH latest AS (
    SELECT DISTINCT ON (quote_id) quote_id,inputs FROM quote_calculations ORDER BY quote_id,version DESC,created_at DESC,id DESC
  ) SELECT q.*,b.business_id,d.rows AS detail_rows,d.version AS detail_version
    FROM quotes q LEFT JOIN business_record_ids b ON b.record_id=q.id AND b.module='quotation'
    LEFT JOIN quote_detail_sets d ON d.quote_id=q.id LEFT JOIN latest l ON l.quote_id=q.id
    WHERE q.deleted_at IS NULL AND EXISTS (
      SELECT 1 FROM jsonb_array_elements(COALESCE(d.rows,l.inputs->'inputs'->'rows','[]'::jsonb)) r
      WHERE coalesce(r->>'referenceBusinessId','')='' AND r->>'groupKey'<>'倒模费'
    ) AND (EXISTS (
      SELECT 1 FROM quote_calculations h CROSS JOIN LATERAL jsonb_array_elements(COALESCE(h.inputs->'inputs'->'rows','[]'::jsonb)) r
      WHERE h.quote_id=q.id AND coalesce(r->>'referenceBusinessId','')<>''
    ) OR EXISTS (
      SELECT 1 FROM jsonb_array_elements(COALESCE(d.rows,l.inputs->'inputs'->'rows','[]'::jsonb)) r WHERE r ? 'referenceSnapshot'
    )) ORDER BY q.id`)).rows
  const calculations = (await client.query<Calculation>('SELECT * FROM quote_calculations WHERE quote_id=ANY($1::uuid[]) ORDER BY quote_id,version,created_at,id', [quotes.map(row => row.id)])).rows
  await client.query('COMMIT')
  const historyByQuote = new Map<string, Calculation[]>()
  for (const calculation of calculations) {
    const list = historyByQuote.get(calculation.quote_id) ?? []
    list.push(calculation)
    historyByQuote.set(calculation.quote_id, list)
  }
  report.scannedQuotes = quotes.length
  for (const scanned of quotes) {
    const history = historyByQuote.get(scanned.id) ?? []
    const last = history.at(-1)
    if (!last) continue
    const initialRows = scanned.detail_rows ?? last.inputs.inputs?.rows ?? []
    let plans = planQuoteReferenceRecovery(initialRows, history)
    if (!plans.length) continue
    report.plannedQuotes += 1
    report.plannedRows += plans.length
    try {
      await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ')
      await client.query("SET LOCAL lock_timeout='3s'")
      await client.query("SET LOCAL statement_timeout='15s'")
      const detail = (await client.query('SELECT * FROM quote_detail_sets WHERE quote_id=$1 FOR UPDATE', [scanned.id])).rows[0]
      const quote = (await client.query<Quote>('SELECT * FROM quotes WHERE id=$1 AND deleted_at IS NULL FOR UPDATE', [scanned.id])).rows[0]!
      assert.ok(quote, 'quote_deleted_since_scan')
      assert.equal(String(quote.version), String(scanned.version), 'quote_changed_since_scan')
      assert.deepEqual(detail?.rows ?? null, scanned.detail_rows, 'detail_changed_since_scan')
      const latest = (await client.query<Calculation>('SELECT * FROM quote_calculations WHERE quote_id=$1 ORDER BY version DESC,created_at DESC,id DESC LIMIT 1', [scanned.id])).rows[0]!
      assert.equal(latest.id, last.id, 'calculation_changed_since_scan')
      const currentRows = detail?.rows ?? latest.inputs.inputs.rows
      const queryable = client as unknown as Parameters<typeof loadQuoteDetailRows>[0]
      const material = String(latest.inputs.inputs.material ?? quote.payload.fields.材质 ?? '')
      const originalCost = calculateQuoteCost(material, latest.inputs.inputs.fields, currentRows)
      const safePlans: typeof plans = []
      for (const plan of plans) {
        const trialRows = currentRows.map((row: RecoveryRow, index: number) => index === plan.index ? plan.after : row)
        const trialCost = calculateQuoteCost(material, latest.inputs.inputs.fields, trialRows)
        const hydrated = await hydrateStoredRows(queryable, [plan.after])
        const allowed = allowedRowsForQuote(hydrated, quote)
        const originalAllowed = allowedRowsForQuote(await hydrateStoredRows(queryable, [plan.before]), quote)
        if (!isDeepStrictEqual(trialCost.breakdown, originalCost.breakdown)) {
          report.skipped.push({ businessId: scanned.business_id, rows: 1, referenceId: plan.referenceId, reason: 'restoring_snapshot_would_change_existing_cost' })
        } else if (originalAllowed.length && !allowed.length) {
          report.skipped.push({ businessId: scanned.business_id, rows: 1, referenceId: plan.referenceId, reason: 'reference_conflicts_with_current_material_or_style' })
        } else safePlans.push(plan)
      }
      plans = safePlans
      if (!plans.length) { await client.query('ROLLBACK'); continue }
      const restored = structuredClone(currentRows) as RecoveryRow[]
      for (const plan of plans) {
        assert.deepEqual(restored[plan.index], plan.before)
        restored[plan.index] = plan.after
      }
      assert.deepEqual(restored.map(businessValues), currentRows.map(businessValues), 'business_inputs_must_not_change')
      const referenceRecords = (await client.query('SELECT category,business_id,feishu_record_id FROM reference_records WHERE deleted_at IS NULL AND (business_id=ANY($1::text[]) OR feishu_record_id=ANY($1::text[]))', [plans.map(plan => plan.referenceId)])).rows
      for (const plan of plans) assert.ok(referenceRecords.some(record => record.category === plan.after.referenceCategory && [record.business_id, record.feishu_record_id].includes(plan.referenceId)), `reference_missing:${plan.referenceId}`)
      const nextCalculation = structuredClone(latest.inputs)
      const occupied = new Set<number>()
      for (const plan of plans) {
        const targets = nextCalculation.inputs.rows.map((row, index) => ({ row, index })).filter(({ row, index }) => !occupied.has(index)
          && (row.id && row.id === plan.before.id || isDeepStrictEqual(businessValues(row), businessValues(plan.before))))
        assert.equal(targets.length, 1, `calculation_row_match_not_unique:${plan.index}`)
        const target = targets[0]!
        occupied.add(target.index)
        nextCalculation.inputs.rows[target.index] = { ...target.row, sourceType: 'reference', referenceBusinessId: plan.referenceId, referenceCategory: plan.after.referenceCategory, referenceSnapshot: plan.after.referenceSnapshot }
      }
      const beforeCost = calculateQuoteCost(material, latest.inputs.inputs.fields, latest.inputs.inputs.rows)
      const afterCost = calculateQuoteCost(material, nextCalculation.inputs.fields, nextCalculation.inputs.rows)
      assert.deepEqual(afterCost.breakdown, beforeCost.breakdown, 'historical_breakdown_would_change')
      assert.equal(afterCost.result, beforeCost.result, 'historical_total_would_change')
      const beforeLoaded = await loadQuoteDetailRows(queryable, quote)
      const version = Number(quote.version) + 1
      const payload = structuredClone(quote.payload)
      payload.fields.本地版本 = version
      nextCalculation.inputs.fields.本地版本 = version
      const backupPath = path.join(directory, `${scanned.business_id ?? scanned.id}-v${quote.version}.json`)
      if (!fs.existsSync(backupPath)) fs.writeFileSync(backupPath, JSON.stringify({ quote, detail, latestCalculation: latest, plans }, null, 2) + '\n', { flag: 'wx' })
      // Dry-run performs the exact writes inside a transaction, validates the real
      // read model, then rolls back. Nothing is externally visible until commit.
      if (detail) await client.query('UPDATE quote_detail_sets SET rows=$2::jsonb,version=version+1,updated_by=NULL,updated_at=now() WHERE quote_id=$1', [scanned.id, JSON.stringify(restored)])
      await client.query('UPDATE quotes SET payload=$2,version=$3,updated_at=now() WHERE id=$1', [scanned.id, payload, version])
      await client.query('INSERT INTO quote_calculations (quote_id,version,result_amount,inputs,rule_version) VALUES ($1,$2,$3,$4,$5)', [scanned.id, version, latest.result_amount, nextCalculation, latest.rule_version])
      await client.query('INSERT INTO quote_snapshots (quote_id,version,payload) VALUES ($1,$2,$3)', [scanned.id, version, payload])
      const afterLoaded = await loadQuoteDetailRows(queryable, { ...quote, payload, version })
      assert.deepEqual(afterLoaded.calculation.breakdown, beforeLoaded.calculation.breakdown, 'live_breakdown_would_change')
      assert.equal(afterLoaded.calculation.result, beforeLoaded.calculation.result, 'live_total_would_change')
      for (const plan of plans) {
        const read = afterLoaded.rows.find(row => row.groupKey === plan.after.groupKey && row.referenceBusinessId === plan.referenceId)
        assert.ok(read, `reference_missing_from_detail_response:${plan.referenceId}`)
      }
      if (apply) {
        const reason = '按用户指令恢复历史计价解析丢失的参考关联；仅有明确快照/历史证据的行，保留人工费用和全部业务输入'
        await insertQuoteSaveRecord(client, { quoteId: scanned.id, actorId: null, action: 'quote.detail.auto_repair', version,
          beforeValue: { rows: currentRows }, afterValue: { rows: restored, reason, batchId, restoredReferenceIds: plans.map(plan => plan.referenceId), detailSetInitialized: Boolean(detail) } })
        await client.query("INSERT INTO audit_logs (id,actor_id,action,entity_type,entity_id,before_value,after_value,source) VALUES ($1,NULL,'quote.detail.reference.restore','quote',$2,$3,$4,'maintenance')", [randomUUID(), scanned.id,
          { version: quote.version, rows: plans.map(plan => plan.before) }, { version, rows: plans.map(plan => plan.after), reason, batchId }])
        await client.query('SELECT pg_notify($1,$2)', ['aibj_quote_updated', JSON.stringify({ recordId: quote.feishu_record_id ?? quote.id, localId: quote.id, action: 'detail_updated' })])
        await client.query('COMMIT')
      } else await client.query('ROLLBACK')
      report.completed.push({ quoteId: scanned.id, businessId: scanned.business_id, previousVersion: quote.version, version, rows: plans.length, initialized: Boolean(detail), amount: quote.final_amount, readAmount: afterLoaded.calculation.result, references: plans.map(plan => plan.referenceId) })
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      report.skipped.push({ quoteId: scanned.id, businessId: scanned.business_id, rows: plans.length, reason: error instanceof Error ? error.message : String(error) })
    }
    saveReport()
  }
  saveReport()
  console.log(JSON.stringify({ ...report, completed: { quotes: report.completed.length, rows: report.completed.reduce((total, entry) => total + Number(entry.rows), 0) }, reportPath: path.join(directory, `${apply ? 'apply' : 'dry-run'}-report.json`) }, null, 2))
} finally {
  await client.end()
}
