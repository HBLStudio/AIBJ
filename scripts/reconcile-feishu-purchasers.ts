import '../shared/load-env.js'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Pool, type PoolClient } from 'pg'
import { loadConfig } from '../shared/config.js'
import { getBitableRecord, parseBaseRecord, type BaseRecord } from '../api/src/feishu-base.js'
import { requestBase } from '../api/src/feishu-base-media.js'
import { personUnionId } from '../api/src/quote-store-records.js'
import { purchaserPayload, purchaserValue, supplierText } from './purchaser-reconcile-model.js'

// Read-only by default. --apply only patches local purchaser fields and contract ownership.
const apply = process.argv.includes('--apply')
const config = loadConfig()
const base = config.FEISHU_LABOR_CONTRACT_BASE_TOKEN
if (!base || !config.FEISHU_NEW_QUOTE_TABLE_ID) throw new Error('source_config_missing')
const tables = [config.FEISHU_NEW_QUOTE_TABLE_ID, 'tbl1chaUIR7FwxIA']
const pool = new Pool({ connectionString: config.DATABASE_URL })
const runId = new Date().toISOString().replaceAll(':', '-')
const directory = path.resolve('outputs', `purchaser-reconcile-${runId}`)
await mkdir(directory, { recursive: true })

type LocalRow = {
  id: string; source_base_token: string; source_table_id: string; record_id: string; supplier_name: string;
  purchaser_union_id: string | null; payload: Record<string, unknown>;
  labor_id: string | null; snapshot: Record<string, unknown> | null;
  contract_id: string | null; contract_payload: Record<string, unknown> | null; owner_id: string | null;
  preserved: unknown;
}
const select = `SELECT pq.id, pq.source_base_token, pq.source_table_id,
  COALESCE(NULLIF(pq.feishu_record_id,''), pq.payload #>> '{source,legacy_record_id}') AS record_id,
  pq.supplier_name, pq.purchaser_union_id, pq.payload,
  l.id AS labor_id, l.snapshot, c.id AS contract_id, c.payload AS contract_payload, c.owner_id,
  jsonb_build_object('pq', to_jsonb(pq) - ARRAY['purchaser_union_id','payload','updated_at'],
    'labor', to_jsonb(l) - ARRAY['snapshot','updated_at'],
    'contract', to_jsonb(c) - ARRAY['owner_id','payload','version','updated_at']) AS preserved
  FROM production_quotes pq
  LEFT JOIN labor_fee_confirmations l ON l.production_quote_id=pq.id AND l.deleted_at IS NULL
  LEFT JOIN supplier_contracts c ON c.production_quote_id=pq.id AND c.deleted_at IS NULL
  WHERE pq.deleted_at IS NULL AND pq.source_table_id = ANY($1::text[])`

async function fetchTable(table: string) {
  const records = new Map<string, BaseRecord>()
  let token = ''
  const seen = new Set<string>()
  do {
    const query = new URLSearchParams({ page_size: '500', ...(token ? { page_token: token } : {}) })
    const data = await requestBase<{ items?: unknown[]; has_more?: boolean; page_token?: string }>(config,
      `/bitable/v1/apps/${base}/tables/${table}/records/search?${query}`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ field_names: ['采购员', '供应商'], automatic_fields: false }),
      })
    if (!Array.isArray(data.items)) throw new Error(`invalid_table_page:${table}`)
    for (const raw of data.items) {
      const record = parseBaseRecord(raw)
      if (!record || records.has(record.record_id)) throw new Error(`invalid_or_duplicate_record:${table}`)
      records.set(record.record_id, record)
    }
    token = data.has_more ? data.page_token ?? '' : ''
    if (data.has_more && (!token || seen.has(token))) throw new Error(`incomplete_pagination:${table}`)
    seen.add(token)
  } while (token)
  console.info(JSON.stringify({ table, remoteRecords: records.size }))
  return records
}

const users = new Map<string, string>()
function differences(row: LocalRow, record: BaseRecord) {
  const buyer = purchaserValue(record.fields?.采购员)
  const owner = buyer.unionId ? users.get(buyer.unionId) : null
  if (buyer.unionId && !owner) throw new Error(`purchaser_user_missing:${buyer.unionId}`)
  const ids = (payload: Record<string, unknown> | null) => personUnionId((payload?.fields as Record<string, unknown> | undefined)?.采购员)
  const reasons: string[] = []
  if (row.purchaser_union_id !== buyer.unionId || ids(row.payload) !== buyer.unionId) reasons.push('quote')
  if (row.labor_id && ids(row.snapshot) !== buyer.unionId) reasons.push('labor')
  if (row.contract_id && (ids(row.contract_payload) !== buyer.unionId || row.owner_id !== owner)) reasons.push('contract')
  if (reasons.length && supplierText(record.fields?.供应商) !== row.supplier_name.trim()) throw new Error('supplier_changed_conflict')
  return { buyer, owner: owner ?? null, reasons }
}

async function patch(client: PoolClient, row: LocalRow, record: BaseRecord) {
  const { buyer, owner, reasons } = differences(row, record)
  if (!reasons.length) return false
  const before = { unionId: row.purchaser_union_id, quote: row.payload.fields, labor: row.snapshot?.fields, contract: row.contract_payload?.fields, owner: row.owner_id }
  if (reasons.includes('quote')) await client.query('UPDATE production_quotes SET purchaser_union_id=$2, payload=$3 WHERE id=$1',
    [row.id, buyer.unionId, purchaserPayload(row.payload, buyer.people)])
  if (reasons.includes('labor')) await client.query('UPDATE labor_fee_confirmations SET snapshot=$2 WHERE id=$1',
    [row.labor_id, purchaserPayload(row.snapshot, buyer.people)])
  if (reasons.includes('contract')) await client.query('UPDATE supplier_contracts SET owner_id=$2, payload=$3, version=version+1 WHERE id=$1',
    [row.contract_id, owner, purchaserPayload(row.contract_payload, buyer.people)])
  const after = (await client.query<LocalRow>(`${select} AND pq.id=$2`, [tables, row.id])).rows[0]!
  if (JSON.stringify(after.preserved) !== JSON.stringify(row.preserved)) throw new Error('protected_fields_changed')
  if (differences(after, record).reasons.length) throw new Error('purchaser_update_not_applied')
  await client.query(`INSERT INTO audit_logs(action,entity_type,entity_id,before_value,after_value,source)
    VALUES('reconcile_feishu_purchaser','production_quote',$1,$2,$3,'repair_script')`,
  [row.id, before, { unionId: buyer.unionId, people: buyer.people, owner, reasons, runId, recordId: row.record_id }])
  return true
}

try {
  for (const user of (await pool.query('SELECT id,feishu_union_id FROM users WHERE is_active=true')).rows) users.set(user.feishu_union_id, user.id)
  const sources = new Map<string, Map<string, BaseRecord>>()
  for (const table of tables) sources.set(table, await fetchTable(table))
  const rows = (await pool.query<LocalRow>(select, [tables])).rows
  const mismatches: Array<{ row: LocalRow; record: BaseRecord; reasons: string[] }> = []
  const exceptions: Array<{ id: string; recordId: string; error: string }> = []
  for (const row of rows) {
    try {
      const record = sources.get(row.source_table_id)?.get(row.record_id)
      if (!record) throw new Error('remote_record_missing')
      const { reasons } = differences(row, record)
      if (reasons.length) mismatches.push({ row, record, reasons })
    } catch (error) { exceptions.push({ id: row.id, recordId: row.record_id, error: (error as Error).message }) }
  }
  await writeFile(path.join(directory, 'before.json'), JSON.stringify({ runId, apply, compared: rows.length, mismatches, exceptions }, null, 2))
  let changed = 0
  async function repair(item: (typeof mismatches)[number]) {
    // Re-fetch each candidate just before locking, then retain concurrent local field changes.
    const client = await pool.connect()
    try {
      let record: BaseRecord | undefined
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          record = await getBitableRecord(config, base!, item.row.source_table_id, item.row.record_id)
          break
        } catch (error) {
          if (attempt === 2 || !/external_request_timeout|Data not ready|Too Many Requests/i.test((error as Error).message)) throw error
          await delay((attempt + 1) * 1000)
        }
      }
      if (!record) throw new Error('source_record_unavailable')
      await client.query('BEGIN')
      await client.query("SET LOCAL lock_timeout='5s'")
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
        [`new_quote:${item.row.source_base_token}:${item.row.source_table_id}:${item.row.record_id}`])
      await client.query('SELECT id FROM production_quotes WHERE id=$1 FOR UPDATE', [item.row.id])
      if (item.row.labor_id) await client.query('SELECT id FROM labor_fee_confirmations WHERE id=$1 FOR UPDATE', [item.row.labor_id])
      if (item.row.contract_id) await client.query('SELECT id FROM supplier_contracts WHERE id=$1 FOR UPDATE', [item.row.contract_id])
      const current = (await client.query<LocalRow>(`${select} AND pq.id=$2`, [tables, item.row.id])).rows[0]
      if (!current) throw new Error('local_record_disappeared')
      const updated = await patch(client, current, record)
      await client.query('COMMIT')
      if (updated) changed++
    } catch (error) {
      await client.query('ROLLBACK')
      exceptions.push({ id: item.row.id, recordId: item.row.record_id, error: (error as Error).message })
    } finally { client.release() }
    if (changed && changed % 50 === 0) console.info(JSON.stringify({ changed }))
  }
  if (apply) {
    let next = 0
    await Promise.all(Array.from({ length: 4 }, async () => {
      while (next < mismatches.length) await repair(mismatches[next++]!)
    }))
  }
  const remaining = []
  for (const row of (await pool.query<LocalRow>(select, [tables])).rows) {
    const record = sources.get(row.source_table_id)?.get(row.record_id)
    if (!record) continue
    try { if (differences(row, record).reasons.length) remaining.push(row.record_id) } catch { /* reported above */ }
  }
  const summary = { runId, apply, compared: rows.length, candidates: mismatches.length,
    reasons: Object.fromEntries(['quote','labor','contract'].map((key) => [key, mismatches.filter((item) => item.reasons.includes(key)).length])),
    changed, remaining, exceptions, directory }
  await writeFile(path.join(directory, 'summary.json'), JSON.stringify(summary, null, 2))
  console.info(JSON.stringify({ ...summary, remaining: remaining.length, exceptions: exceptions.length }))
  if (apply && (remaining.length || exceptions.length)) process.exitCode = 2
} finally { await pool.end() }
