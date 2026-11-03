import '../shared/load-env.js'
import { Client } from 'pg'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  DEFAULT_FEISHU_PEARL_PRICE_BASE_TOKEN,
  DEFAULT_FEISHU_PEARL_PRICE_TABLE_ID,
} from '../shared/config.js'
import { PEARL_TABLE, REFERENCE_TABLE_NAMES, STONE_TABLE, referenceIdFieldFor, writesReferenceToFeishu } from '../shared/reference-config.js'
import { parseBaseRecordListResponse, parseBaseTableListResponse } from '../shared/base-cli.js'
import { runLarkCli } from '../shared/lark-cli.js'
import { parseBaseRecord } from '../api/src/feishu-base.js'
import { overlayPearlUnitPricesFromSourceRows, pickPearlPriceSourceRow } from '../api/src/pearl-price-sync.js'
import { assignSystemBusinessId } from '../shared/reference-ids.js'
import { preserveLocalReferenceImageFields, preserveSupplierLeadTimeField, referencePayloadFields } from '../shared/reference-data-fields.js'
import { ensureStoneShapeCatalog } from '../api/src/stone-shape-catalog.js'
import { stoneShapePairKey } from '../shared/stone-shape-catalog.js'

const MAX_REFERENCE_RECORDS = 50_000
const baseToken = process.env.FEISHU_QUOTE_BASE_TOKEN
if (!baseToken) throw new Error('FEISHU_QUOTE_BASE_TOKEN is required.')
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.')

type Table = { id: string; name: string; records_count: number; rev: number }

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function runCliWithRetry(args: string[]) {
  let lastError: unknown
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      return await runCli(args)
    } catch (error) {
      lastError = error
      const message = error instanceof Error ? error.message : String(error)
      if (!/1254291/.test(message) || attempt === 5) throw error
      await sleep(1500 * attempt)
    }
  }
  throw lastError
}

async function writeAssignedIdsToFeishu(table: Table, records: Array<{ recordId: string; businessId: string }>) {
  if (!records.length) return
  const idField = referenceIdFieldFor(table.name)
  const dir = join('tmp', 'reference-id-write')
  mkdirSync(dir, { recursive: true })
  for (let index = 0; index < records.length; index += 200) {
    const chunk = records.slice(index, index + 200)
    const update_records: Record<string, Record<string, string>> = {}
    for (const row of chunk) update_records[row.recordId] = { [idField]: row.businessId }
    const jsonPath = join(dir, `${table.id}-${index}.json`)
    writeFileSync(jsonPath, JSON.stringify({ update_records }), 'utf8')
    await runCliWithRetry([
      'base', '+record-batch-update',
      '--base-token', baseToken!,
      '--table-id', table.id,
      '--json', `@${jsonPath.replaceAll('\\', '/')}`,
      '--as', 'user',
      '--format', 'json',
    ])
    if (index + 200 < records.length) await sleep(250)
  }
  console.info(`Wrote ${records.length} assigned IDs back to Feishu ${table.name}.`)
}

async function runCli(args: string[]) {
  const result = await runLarkCli(args, { maxBuffer: 64 * 1024 * 1024 })
  return result.stdout
}

async function readTables(): Promise<Table[]> {
  const response = parseBaseTableListResponse(await runCli(['base', '+table-list', '--base-token', baseToken!, '--as', 'user', '--format', 'json', '--limit', '100']))
  if (!response.ok) throw new Error('Failed to list Base tables.')
  return response.data.tables.filter((table) => REFERENCE_TABLE_NAMES.includes(table.name))
}

async function readRecords(table: Table, token = baseToken!) {
  const rows: Array<{ recordId: string; fields: Record<string, unknown> }> = []
  const seenRecordIds = new Set<string>()
  let offset = 0
  let revision = table.rev

  while (true) {
    const response = await runCli([
      'base', '+record-list',
      '--base-token', token,
      '--table-id', table.id,
      '--limit', '200',
      '--offset', String(offset),
      '--format', 'json',
      '--as', 'user',
    ])
    const parsed = parseBaseRecordListResponse(response)
    if (!parsed.ok) throw new Error(`Failed to read ${table.name}.`)
    revision = parsed.data.rev
    for (let index = 0; index < parsed.data.data.length; index += 1) {
      const recordId = parsed.data.record_id_list[index]!
      if (seenRecordIds.has(recordId)) throw new Error(`Duplicate record ${recordId} while reading ${table.name}.`)
      seenRecordIds.add(recordId)
      const fields = Object.fromEntries(parsed.data.fields.map((name, fieldIndex) => [name, parsed.data.data[index]?.[fieldIndex] ?? null]))
      const record = parseBaseRecord({ record_id: recordId, fields })
      if (!record) throw new Error(`Reference table ${table.name} contains an invalid or oversized record.`)
      rows.push({ recordId, fields: record.fields ?? {} })
      if (rows.length > MAX_REFERENCE_RECORDS) throw new Error(`Reference table ${table.name} exceeds the safe record limit.`)
    }
    if (!parsed.data.has_more) break
    if (parsed.data.data.length === 0) throw new Error(`Empty page while reading ${table.name}.`)
    offset += parsed.data.data.length
  }

  return { rows, revision }
}



const tables = await readTables()
if (!tables.length) throw new Error('No configured reference tables were found in Base.')

const writebackFailures: string[] = []
const client = new Client({ connectionString: process.env.DATABASE_URL })
await client.connect()
try {
  for (const table of tables) {
    const { rows, revision } = await readRecords(table)
    const records = rows
      .map((row) => {
        const assigned = assignSystemBusinessId(table.name, row.fields)
        return { ...row, fields: assigned.fields, businessId: assigned.businessId, idAssigned: assigned.assigned }
      })
    const skipped = records.filter((row) => !row.businessId)
    if (skipped.length) {
      console.warn(
        `Skipping ${skipped.length} ${table.name} rows without a system business ID: ${skipped.map((row) => row.recordId).join(', ')}`,
      )
    }
    const recordsWithId = records.filter((row) => row.businessId)

    await client.query('BEGIN')
    try {
      await client.query<{ id: string }>(
        `INSERT INTO feishu_tables (app_token, table_id, table_name, entity_type, sync_scope, source_revision, last_synced_at)
         VALUES ($1, $2, $3, 'reference', 'reference', $4, now())
         ON CONFLICT (app_token, table_id) DO UPDATE
         SET table_name = EXCLUDED.table_name, entity_type = EXCLUDED.entity_type,
             sync_scope = EXCLUDED.sync_scope, source_revision = EXCLUDED.source_revision,
             last_synced_at = now(), updated_at = now()
         RETURNING id`,
        [baseToken, table.id, table.name, revision],
      )
      const existing = await client.query<{ feishu_record_id: string; payload: unknown }>(
        `SELECT feishu_record_id, payload FROM reference_records WHERE category = $1 AND feishu_record_id IS NOT NULL`,
        [table.name],
      )
      const localByFeishuId = new Map(existing.rows.map((row) => [row.feishu_record_id, referencePayloadFields(row.payload)]))
      const activeRecordIds: string[] = []
      const stonePairs: Record<string, unknown>[] = []
      for (const record of recordsWithId) {
        activeRecordIds.push(record.recordId)
        const localFields = localByFeishuId.get(record.recordId) ?? {}
        const inboundFields = table.name === '供应商花名册'
          ? preserveSupplierLeadTimeField(record.fields, localFields)
          : record.fields
        const fields = preserveLocalReferenceImageFields(localFields, inboundFields)
        await client.query(
          `INSERT INTO reference_records (category, business_id, feishu_record_id, source_version, payload, synced_at, deleted_at)
           VALUES ($1, $2, $3, $4, $5, now(), NULL)
           ON CONFLICT (category, feishu_record_id) DO UPDATE
           SET business_id = EXCLUDED.business_id, source_version = EXCLUDED.source_version,
               payload = EXCLUDED.payload, synced_at = now(), deleted_at = NULL`,
          [table.name, record.businessId, record.recordId, revision, { source: { table_id: table.id, revision }, fields }],
        )
        if (table.name === STONE_TABLE) stonePairs.push(fields)
      }
      if (stonePairs.length) {
        const seen = new Set<string>()
        for (const fields of stonePairs) {
          const key = stoneShapePairKey(fields)
          if (!key || seen.has(key)) continue
          seen.add(key)
          await ensureStoneShapeCatalog(client, fields)
        }
      }
      await client.query(
        activeRecordIds.length
          ? `UPDATE reference_records SET deleted_at = now()
             WHERE category = $1 AND deleted_at IS NULL AND NOT (feishu_record_id = ANY($2::text[]))`
          : `UPDATE reference_records SET deleted_at = now()
             WHERE category = $1 AND deleted_at IS NULL`,
        activeRecordIds.length ? [table.name, activeRecordIds] : [table.name],
      )
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    }
    console.info(`Synced ${recordsWithId.length}/${rows.length} records from ${table.name}.`)
    if (table.name === PEARL_TABLE) {
      const pearlPriceBase = process.env.FEISHU_PEARL_PRICE_BASE_TOKEN || DEFAULT_FEISHU_PEARL_PRICE_BASE_TOKEN
      const pearlPriceTableId = process.env.FEISHU_PEARL_PRICE_TABLE_ID || DEFAULT_FEISHU_PEARL_PRICE_TABLE_ID
      const source = await readRecords({
        id: pearlPriceTableId,
        name: '珍珠采购明细',
        records_count: 0,
        rev: 0,
      }, pearlPriceBase)
      const prices = source.rows.flatMap((row) => {
        const picked = pickPearlPriceSourceRow(row.fields)
        return picked ? [picked] : []
      })
      await client.query('BEGIN')
      try {
        const overlay = await overlayPearlUnitPricesFromSourceRows(client, prices)
        await client.query('COMMIT')
        console.info(`Overlaid ${overlay.updated} pearl unit prices from 珍珠采购明细 (${overlay.unmatched} unmatched).`)
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      }
    }
    const idWritebacks = writesReferenceToFeishu(table.name)
      ? recordsWithId
        .filter((row) => row.idAssigned && row.businessId)
        .map((row) => ({ recordId: row.recordId, businessId: row.businessId }))
      : []
    try {
      await writeAssignedIdsToFeishu(table, idWritebacks)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      writebackFailures.push(`${table.name}: ${message.slice(0, 300)}`)
      console.error(`Failed to write assigned IDs back to Feishu ${table.name}: ${message}`)
    }
  }
} finally {
  await client.end()
}
if (writebackFailures.length) {
  throw new Error(`Failed to write assigned IDs back to Feishu: ${writebackFailures.join('; ')}`)
}
