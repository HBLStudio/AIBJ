import '../shared/load-env.js'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { Client } from 'pg'
import { PRODUCTION_WORKFLOW_STATUSES } from '../shared/production-order-workflow.js'

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.')

const client = new Client({ connectionString: process.env.DATABASE_URL })
const schema = `aibj_migration_probe_${randomUUID().replaceAll('-', '')}`
const migrationDirectory = path.resolve('db/migrations')
const migrationNames = (await readdir(migrationDirectory)).filter((name) => name.endsWith('.sql')).sort()

try {
  await client.connect()
  await client.query(`CREATE SCHEMA "${schema}"`)
  await client.query(`SET search_path TO "${schema}", public`)
  for (const name of migrationNames) {
    const sql = await readFile(path.join(migrationDirectory, name), 'utf8')
    await client.query('BEGIN')
    try {
      await client.query(sql)
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw new Error(`migration ${name} failed in isolated schema`, { cause: error })
    }
  }

  const requiredIndexes = ['audit_logs_entity_idx', 'quote_save_records_quote_created_idx', 'labor_save_records_labor_created_idx', 'contract_save_records_contract_created_idx', 'jobs_dead_letter_review_idx', 'production_quotes_related_quote_status_idx', 'production_quotes_production_order_status_idx', 'production_quotes_production_record_status_idx', 'quote_calculations_latest_by_quote_idx', 'quotes_owner_id_active_idx', 'quotes_salesperson_union_id_active_idx', 'quotes_quoter_union_id_active_idx', 'quotes_test_record_owner_idx', 'production_orders_test_record_owner_idx', 'production_quotes_test_record_owner_idx', 'labor_fee_confirmations_pq_id_idx', 'supplier_contracts_pq_id_idx', 'production_quotes_order_id_all_idx', 'production_quotes_record_id_all_idx', 'quotes_style_expr_idx', 'quotes_recognizing_active_idx', 'quotes_legacy_import_active_idx', 'production_orders_created_active_idx', 'audit_logs_production_push_idx', 'audit_logs_labor_submit_review_idx', 'audit_logs_labor_approve_idx', 'audit_logs_contract_entry_order_idx', 'audit_logs_contract_export_idx']
  const indexResult = await client.query<{ indexname: string; indexdef: string }>(
    `SELECT indexname, indexdef
       FROM pg_indexes
      WHERE schemaname = $1 AND indexname = ANY($2::text[])`,
    [schema, requiredIndexes],
  )
  const indexes = new Map(indexResult.rows.map((row) => [row.indexname, row.indexdef]))
  const missingIndexes = requiredIndexes.filter((name) => !indexes.has(name))
  if (missingIndexes.length) throw new Error(`required pagination indexes missing: ${missingIndexes.join(', ')}`)
  if (!indexes.get('audit_logs_entity_idx')?.includes('created_at DESC')) throw new Error('audit_logs_entity_idx must order by created_at DESC')
  if (!indexes.get('quote_save_records_quote_created_idx')?.includes('created_at DESC')) throw new Error('quote_save_records_quote_created_idx must order by created_at DESC')
  if (!indexes.get('labor_save_records_labor_created_idx')?.includes('created_at DESC')) throw new Error('labor_save_records_labor_created_idx must order by created_at DESC')
  if (!indexes.get('contract_save_records_contract_created_idx')?.includes('created_at DESC')) throw new Error('contract_save_records_contract_created_idx must order by created_at DESC')
  if (!indexes.get('jobs_dead_letter_review_idx')?.includes('dead_lettered_at DESC NULLS LAST, created_at DESC, id DESC')) throw new Error('jobs_dead_letter_review_idx must match dead-letter review ordering')
  if (!indexes.get('jobs_dead_letter_review_idx')?.includes("status = 'dead_letter'")) throw new Error('jobs_dead_letter_review_idx must be partial for dead letters')
  if (!indexes.get('production_quotes_related_quote_status_idx')?.includes("NULLIF(btrim((payload #>> '{fields,关联报价ID}'::text[])), ''::text)")) throw new Error('production_quotes_related_quote_status_idx must index normalized related quote IDs')
  if (!indexes.get('production_quotes_production_order_status_idx')?.includes('production_order_id, updated_at DESC, id DESC')) throw new Error('production_quotes_production_order_status_idx must support latest status lookup by local order')
  if (!indexes.get('production_quotes_production_record_status_idx')?.includes('production_record_id, updated_at DESC, id DESC')) throw new Error('production_quotes_production_record_status_idx must support latest status lookup by Feishu record')
  if (!indexes.get('quote_calculations_latest_by_quote_idx')?.includes('quote_id, version DESC, created_at DESC, id DESC')) throw new Error('quote_calculations_latest_by_quote_idx must support latest calculation lookup by quote')

  const workflowConstraint = await client.query<{ definition: string }>(
    `SELECT pg_get_constraintdef(c.oid) AS definition
       FROM pg_constraint c
       JOIN pg_class t ON t.oid = c.conrelid
       JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = $1 AND t.relname = 'production_orders'
        AND c.conname = 'production_orders_workflow_status_check'`,
    [schema],
  )
  const workflowStatuses = new Set(
    [...(workflowConstraint.rows[0]?.definition ?? '').matchAll(/'([^']+)'::text/g)].map((match) => match[1]),
  )
  const missingWorkflowStatuses = [...PRODUCTION_WORKFLOW_STATUSES, '待寄回样品'].filter((status) => !workflowStatuses.has(status))
  if (missingWorkflowStatuses.length) throw new Error('production workflow constraint rejects required statuses: ' + missingWorkflowStatuses.join(', '))

  // Exercise ordering together with the real business-id and timestamp triggers.
  // All writes are confined to the newly created migration probe schema.
  const quoteA = randomUUID(), quoteB = randomUUID(), quoteCopy = randomUUID()
  await client.query(
    `INSERT INTO quotes (id, status, payload, created_at) VALUES
      ($1, 'business_confirmation', '{"fields":{"产品描述":"先保存"}}', '2026-11-10T01:00:00Z'),
      ($2, 'business_confirmation', '{"fields":{"产品描述":"后保存"}}', '2026-11-09T01:00:00Z')`,
    [quoteA, quoteB],
  )
  const readQuotePositions = async () => (await client.query<{ quote_id: string }>(
    'SELECT quote_id FROM quote_list_positions ORDER BY position',
  )).rows.map((row) => row.quote_id)
  assert.deepEqual(await readQuotePositions(), [quoteA, quoteB], 'new quotes append independently of their creation timestamps')
  const originalQuotes = (await client.query('SELECT id, version, payload, created_at, updated_at FROM quotes ORDER BY id')).rows
  await client.query('BEGIN')
  await client.query(`INSERT INTO quotes (id, status) VALUES ($1, 'business_confirmation')`, [quoteCopy])
  await client.query('SELECT place_quote_after($1::uuid, $2::uuid)', [quoteCopy, quoteA])
  await client.query('COMMIT')
  assert.deepEqual(await readQuotePositions(), [quoteCopy, quoteA, quoteB], 'copy appears below source in descending display order')
  assert.deepEqual(
    (await client.query('SELECT id, version, payload, created_at, updated_at FROM quotes WHERE id = ANY($1::uuid[]) ORDER BY id', [[quoteA, quoteB]])).rows,
    originalQuotes,
    'moving positions must not touch existing quote content, versions or timestamps',
  )
  const businessIds = await client.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM business_record_ids WHERE module = 'quotation' AND record_id = ANY($1::uuid[])`,
    [[quoteA, quoteB, quoteCopy]],
  )
  assert.equal(businessIds.rows[0]?.count, 3, 'ordering trigger must preserve business identifier generation')
  await client.query(
    `INSERT INTO quotes (id, status) VALUES ($1, 'business_confirmation')
     ON CONFLICT (id) DO UPDATE SET sync_status = 'synced'`, [quoteA],
  )
  assert.deepEqual(await readQuotePositions(), [quoteCopy, quoteA, quoteB], 'sync upsert must not allocate a new position')
  await client.query('BEGIN')
  const rollbackQuote = randomUUID()
  await client.query(`INSERT INTO quotes (id, status) VALUES ($1, 'business_confirmation')`, [rollbackQuote])
  await client.query('SELECT place_quote_after($1::uuid, $2::uuid)', [rollbackQuote, quoteA])
  await client.query('ROLLBACK')
  assert.deepEqual(await readQuotePositions(), [quoteCopy, quoteA, quoteB], 'rolled-back copy must restore all positions')

  await client.query('BEGIN')
  await client.query('CREATE TABLE migration_rollback_probe (id integer PRIMARY KEY)')
  await client.query('INSERT INTO migration_rollback_probe VALUES (1)')
  await client.query('ROLLBACK')
  const rollbackCheck = await client.query<{ exists: boolean }>(
    `SELECT to_regclass($1) IS NOT NULL AS exists`,
    [`${schema}.migration_rollback_probe`],
  )
  if (rollbackCheck.rows[0]?.exists) throw new Error('rollback sentinel table remained after rollback')
  console.info(JSON.stringify({ ok: true, migrationCount: migrationNames.length, quoteOrderingChecks: 6, schema }))
} finally {
  await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => undefined)
  await client.end().catch(() => undefined)
}
