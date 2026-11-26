import '../shared/load-env.js'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import pg from 'pg'
import {
  alignedReferenceWriteJobOutboxIds,
  verifiedReferenceWriteMatchesRemote,
  verifiedReferenceWriteTableId,
} from '../shared/reference-writeback-reconciliation.js'

const usage = 'usage: npm.cmd run db:reconcile-reference-writebacks -- --job-id <uuid> [--job-id <uuid>] --table-id <tbl...> --evidence-file <.tmp-json> [--apply --confirm <count>]'
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const tableIdPattern = /^tbl[a-zA-Z0-9]+$/
const categoryAllowlist = new Set(['石头表'])

type CliEvidence = {
  ok?: unknown
  identity?: unknown
  data?: {
    data?: unknown
    fields?: unknown
    field_type_list?: unknown
    record_id_list?: unknown
    has_more?: unknown
  }
}

type VerifiedRemoteRecord = { recordId: string; fields: Record<string, unknown>; fieldTypes: Record<string, string> }
type ReconciliationRow = {
  job_id: string
  job_type: string
  job_status: string
  attempts: number
  last_error: string | null
  job_payload: Record<string, unknown>
  outbox_id: string | null
  outbox_status: string | null
  outbox_topic: string | null
  outbox_aggregate_id: string | null
  outbox_payload: Record<string, unknown> | null
  reference_id: string | null
  category: string | null
  business_id: string | null
  feishu_record_id: string | null
  source_version: string | null
  sync_status: string | null
  deleted_at: Date | null
  configured_table_id: string | null
  reference_payload: { source?: { table_id?: unknown }; fields?: unknown } | null
}

function valuesFor(args: string[], option: string): string[] {
  const values: string[] = []
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] !== option) continue
    const value = args[index + 1]
    if (!value || value.startsWith('--')) throw new Error(`${option}_value_required; ${usage}`)
    values.push(value)
    index += 1
  }
  return values
}

function parseArgs(args: string[]) {
  const jobIds = valuesFor(args, '--job-id')
  const tableIds = valuesFor(args, '--table-id')
  const evidenceFiles = valuesFor(args, '--evidence-file')
  const confirmations = valuesFor(args, '--confirm')
  const applyCount = args.filter((argument) => argument === '--apply').length
  const allowed = new Set(['--job-id', '--table-id', '--evidence-file', '--confirm', '--apply'])
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index]!
    if (!allowed.has(argument)) throw new Error(`unknown_option:${argument}; ${usage}`)
    if (['--job-id', '--table-id', '--evidence-file', '--confirm'].includes(argument)) index += 1
  }
  if (jobIds.length < 1 || jobIds.length > 20 || jobIds.some((id) => !uuidPattern.test(id)) || new Set(jobIds).size !== jobIds.length) {
    throw new Error(`job_ids_invalid; ${usage}`)
  }
  if (tableIds.length !== 1 || !tableIdPattern.test(tableIds[0]!)) throw new Error(`table_id_invalid; ${usage}`)
  if (evidenceFiles.length !== 1) throw new Error(`evidence_file_required; ${usage}`)
  if (applyCount > 1 || confirmations.length > 1) throw new Error(`apply_or_confirm_repeated; ${usage}`)
  const apply = applyCount === 1
  if (!apply && confirmations.length) throw new Error(`confirm_requires_apply; ${usage}`)
  if (apply && confirmations[0] !== String(jobIds.length)) throw new Error(`confirmation_must_match_job_count; ${usage}`)
  return { jobIds, tableId: tableIds[0]!, evidenceFile: evidenceFiles[0]!, apply }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function evidenceRows(evidence: CliEvidence): Map<string, VerifiedRemoteRecord> {
  if (evidence.ok !== true || evidence.identity !== 'bot' || !evidence.data || evidence.data.has_more !== false) {
    throw new Error('remote_evidence_not_complete_bot_read')
  }
  const ids = evidence.data.record_id_list
  const fields = evidence.data.fields
  const fieldTypes = evidence.data.field_type_list
  const rows = evidence.data.data
  if (!Array.isArray(ids) || !Array.isArray(fields) || !Array.isArray(fieldTypes) || !Array.isArray(rows)
    || ids.length !== rows.length || fields.length !== fieldTypes.length) {
    throw new Error('remote_evidence_shape_invalid')
  }
  const result = new Map<string, VerifiedRemoteRecord>()
  for (let index = 0; index < ids.length; index += 1) {
    const recordId = ids[index]
    const values = rows[index]
    if (typeof recordId !== 'string' || !Array.isArray(values) || values.length !== fields.length) {
      throw new Error('remote_evidence_row_invalid')
    }
    if (result.has(recordId)) throw new Error('remote_evidence_duplicate_record_id')
    const recordFields: Record<string, unknown> = {}
    const recordFieldTypes: Record<string, string> = {}
    for (let column = 0; column < fields.length; column += 1) {
      const name = fields[column]
      const fieldType = fieldTypes[column]
      if (typeof name !== 'string' || !name.trim() || typeof fieldType !== 'string' || !fieldType.trim()) throw new Error('remote_evidence_field_invalid')
      recordFields[name] = values[column]
      recordFieldTypes[name] = fieldType
    }
    result.set(recordId, { recordId, fields: recordFields, fieldTypes: recordFieldTypes })
  }
  return result
}

function resolveEvidencePath(input: string) {
  const root = path.resolve('.tmp')
  const resolved = path.resolve(input)
  if (!resolved.startsWith(`${root}${path.sep}`)) throw new Error('evidence_file_must_be_inside_tmp')
  return resolved
}

async function readRows(client: pg.Client, jobIds: string[], baseToken: string): Promise<ReconciliationRow[]> {
  const result = await client.query<ReconciliationRow>(
    `SELECT j.id AS job_id, j.job_type, j.status AS job_status, j.attempts, j.last_error, j.payload AS job_payload,
            o.id::text AS outbox_id, o.status AS outbox_status, o.topic AS outbox_topic,
            o.aggregate_id::text AS outbox_aggregate_id, o.payload AS outbox_payload,
            r.id::text AS reference_id, r.category, r.business_id, r.feishu_record_id,
            r.source_version::text AS source_version, r.sync_status, r.deleted_at, r.payload AS reference_payload,
            (SELECT table_id FROM feishu_tables
              WHERE app_token = $2 AND table_name = r.category AND entity_type = 'reference' AND enabled = true
              LIMIT 1) AS configured_table_id
       FROM jobs j
       LEFT JOIN outbox_messages o ON o.id::text = j.payload->>'outboxId'
       LEFT JOIN reference_records r ON r.id::text = j.payload->>'referenceId'
      WHERE j.id = ANY($1::uuid[])
      ORDER BY j.id`, [jobIds, baseToken],
  )
  return result.rows
}

async function assertNoActiveSiblingWrites(client: pg.Client, rows: ReconciliationRow[]) {
  const referenceIds = rows.map((row) => row.reference_id!).filter(Boolean)
  const jobs = await client.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM jobs
      WHERE job_type = 'feishu.reference.write'
        AND payload->>'referenceId' = ANY($1::text[])
        AND status IN ('pending', 'retrying', 'running')`, [referenceIds],
  )
  const outbox = await client.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM outbox_messages
      WHERE topic = 'feishu.reference.write' AND aggregate_id = ANY($1::uuid[])
        AND status IN ('pending', 'retrying', 'running')`, [referenceIds],
  )
  if (Number(jobs.rows[0]?.count ?? -1) !== 0 || Number(outbox.rows[0]?.count ?? -1) !== 0) {
    throw new Error('active_sibling_reference_write_exists')
  }
}

function validateRows(
  rows: ReconciliationRow[],
  jobIds: string[],
  tableId: string,
  remoteRecords: Map<string, VerifiedRemoteRecord>,
) {
  if (rows.length !== jobIds.length || new Set(rows.map((row) => row.job_id)).size !== jobIds.length) {
    throw new Error('selected_reference_write_jobs_not_found')
  }
  const reconciliations = rows.map((row) => {
    const referenceId = row.job_payload.referenceId
    const outboxId = row.job_payload.outboxId
    const refPayload = row.reference_payload
    const localFields = refPayload?.fields
    const resolvedTableId = verifiedReferenceWriteTableId(refPayload?.source?.table_id, row.configured_table_id)
    const remote = row.feishu_record_id ? remoteRecords.get(row.feishu_record_id) : undefined
    if (row.job_type !== 'feishu.reference.write' || row.job_status !== 'dead_letter'
      || row.last_error !== 'external_request_timeout' || row.outbox_status !== 'dead_letter'
      || row.outbox_topic !== 'feishu.reference.write' || !row.outbox_id || row.outbox_id !== outboxId
      || row.outbox_aggregate_id !== row.reference_id || row.outbox_payload?.referenceId !== referenceId
      || !row.reference_id || row.reference_id !== referenceId || !row.category || !categoryAllowlist.has(row.category)
      || !row.business_id || !row.feishu_record_id || row.sync_status !== 'pending' || row.deleted_at
      || !row.source_version || !remote || !isObject(localFields)
      || resolvedTableId !== tableId) {
      throw new Error(`reference_write_state_not_reconcilable:${row.job_id}`)
    }
    if (!verifiedReferenceWriteMatchesRemote({
      category: row.category,
      businessId: row.business_id,
      feishuRecordId: row.feishu_record_id,
      fields: localFields,
      remote,
    })) {
      throw new Error(`verified_remote_record_mismatch:${row.job_id}`)
    }
    return {
      jobId: row.job_id,
      outboxId: row.outbox_id,
      referenceId: row.reference_id,
      businessId: row.business_id,
      feishuRecordId: row.feishu_record_id,
      sourceVersion: row.source_version,
      attempts: row.attempts,
      category: row.category,
      tableId,
      verifiedLocalFieldNames: Object.keys(localFields),
    }
  })
  if (remoteRecords.size !== reconciliations.length) throw new Error('remote_evidence_count_does_not_match_selected_jobs')
  return reconciliations
}

const options = parseArgs(process.argv.slice(2))
const evidencePath = resolveEvidencePath(options.evidenceFile)
const evidence = JSON.parse(await readFile(evidencePath, 'utf8')) as CliEvidence
const remoteRecords = evidenceRows(evidence)
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.')
if (!process.env.FEISHU_QUOTE_BASE_TOKEN) throw new Error('FEISHU_QUOTE_BASE_TOKEN is required.')

const client = new pg.Client({ connectionString: process.env.DATABASE_URL, application_name: 'reference-writeback-local-reconciliation' })
await client.connect()
try {
  const initialRows = await readRows(client, options.jobIds, process.env.FEISHU_QUOTE_BASE_TOKEN)
  const beforePlan = validateRows(initialRows, options.jobIds, options.tableId, remoteRecords)
  await assertNoActiveSiblingWrites(client, initialRows)
  const report = { mode: options.apply ? 'apply' : 'dry_run', verifiedBy: 'project-bot Base record read', tableId: options.tableId, reconciliations: beforePlan }
  if (!options.apply) {
    console.info(JSON.stringify({ ...report, applied: false, next: `Review this report, then rerun with --apply --confirm ${options.jobIds.length}.` }))
    process.exitCode = 0
  } else {
    await client.query('BEGIN')
    try {
      await client.query('SELECT id FROM jobs WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [options.jobIds])
      const outboxIds = beforePlan.map((item) => item.outboxId)
      const referenceIds = beforePlan.map((item) => item.referenceId)
      await client.query('SELECT id FROM outbox_messages WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [outboxIds])
      await client.query('SELECT id FROM reference_records WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [referenceIds])
      const lockedRows = await readRows(client, options.jobIds, process.env.FEISHU_QUOTE_BASE_TOKEN!)
      const lockedPlan = validateRows(lockedRows, options.jobIds, options.tableId, remoteRecords)
      await assertNoActiveSiblingWrites(client, lockedRows)
      const alignedJobOutboxIds = alignedReferenceWriteJobOutboxIds(lockedPlan)

      const logDirectory = path.resolve('logs')
      await mkdir(logDirectory, { recursive: true })
      const logPath = path.join(logDirectory, `reconcile-reference-writebacks-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
      const before = lockedRows.map((row) => ({
        jobId: row.job_id,
        jobStatus: row.job_status,
        jobAttempts: row.attempts,
        jobError: row.last_error,
        outboxId: row.outbox_id,
        outboxStatus: row.outbox_status,
        referenceId: row.reference_id,
        businessId: row.business_id,
        feishuRecordId: row.feishu_record_id,
        sourceVersion: row.source_version,
        syncStatus: row.sync_status,
      }))
      await writeFile(logPath, `${JSON.stringify({ ...report, state: 'prepared', before }, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' })

      const references = await client.query<{ id: string }>(
        `UPDATE reference_records AS reference
            SET sync_status = 'synced', last_sync_error = NULL, synced_at = now()
           FROM unnest($1::uuid[], $2::bigint[], $3::text[]) AS expected(id, source_version, feishu_record_id)
          WHERE reference.id = expected.id AND reference.sync_status = 'pending' AND reference.deleted_at IS NULL
            AND reference.source_version = expected.source_version AND reference.feishu_record_id = expected.feishu_record_id
          RETURNING reference.id::text AS id`,
        [lockedPlan.map((item) => item.referenceId), lockedPlan.map((item) => item.sourceVersion), lockedPlan.map((item) => item.feishuRecordId)],
      )
      if (references.rowCount !== lockedPlan.length) throw new Error('reference_reconcile_write_count_mismatch')

      const outbox = await client.query<{ id: string }>(
        `UPDATE outbox_messages AS message
            SET status = 'completed', last_error = NULL, processed_at = now(), leased_until = NULL
           FROM unnest($1::uuid[], $2::uuid[]) AS expected(id, aggregate_id)
          WHERE message.id = expected.id AND message.aggregate_id = expected.aggregate_id
            AND message.status = 'dead_letter' AND message.topic = 'feishu.reference.write'
          RETURNING message.id::text AS id`,
        [lockedPlan.map((item) => item.outboxId), lockedPlan.map((item) => item.referenceId)],
      )
      if (outbox.rowCount !== lockedPlan.length) throw new Error('reference_reconcile_outbox_count_mismatch')

      const jobs = await client.query<{ id: string }>(
        `UPDATE jobs AS job
            SET status = 'completed', completed_at = now(), leased_until = NULL, lease_owner = NULL,
                last_error = NULL, dead_lettered_at = NULL
           FROM unnest($1::uuid[], $2::uuid[]) AS expected(id, outbox_id)
          WHERE job.id = expected.id AND job.status = 'dead_letter' AND job.job_type = 'feishu.reference.write'
            AND job.payload->>'outboxId' = expected.outbox_id::text
          RETURNING job.id::text AS id`,
        [alignedJobOutboxIds.jobIds, alignedJobOutboxIds.outboxIds],
      )
      if (jobs.rowCount !== options.jobIds.length) throw new Error('reference_reconcile_job_count_mismatch')
      await client.query('COMMIT')

      const afterRows = await readRows(client, options.jobIds)
      if (afterRows.some((row) => row.job_status !== 'completed' || row.outbox_status !== 'completed' || row.sync_status !== 'synced')) {
        throw new Error('reference_reconcile_postcondition_failed')
      }
      const remaining = await client.query<{ count: string }>(`SELECT count(*)::text AS count FROM jobs WHERE status = 'dead_letter'`)
      const completed = { ...report, applied: true, before, after: afterRows.map((row) => ({ jobId: row.job_id, jobStatus: row.job_status, outboxStatus: row.outbox_status, syncStatus: row.sync_status })), remainingDeadLetters: Number(remaining.rows[0]?.count ?? -1), logPath }
      await writeFile(logPath, `${JSON.stringify({ ...completed, state: 'completed' }, null, 2)}\n`, 'utf8')
      console.info(JSON.stringify(completed))
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw error
    }
  }
} finally {
  await client.end()
}
