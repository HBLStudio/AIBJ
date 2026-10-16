import '../shared/load-env.js'
import { unlink, writeFile } from 'node:fs/promises'
import { Client } from 'pg'
import { parseRecognitionResult } from '../shared/recognition.js'
import { parseBaseCliEnvelope, parseBaseRecordListResponse } from '../shared/base-cli.js'
import { loadConfig } from '../shared/config.js'
import { runLarkCli } from '../shared/lark-cli.js'

const config = loadConfig()
const baseToken = config.FEISHU_QUOTE_BASE_TOKEN
const tableId = config.FEISHU_QUOTE_TABLE_ID
if (!baseToken || !tableId) throw new Error('FEISHU_QUOTE_BASE_NOT_CONFIGURED')
const tableName = '珠宝报价记录'

type ImportedQuote = {
  recordId: string
  fields: Record<string, unknown>
  revision: number
  createdAt: string | null
}

const fieldMappings = [
  ['报价ID', 'fldeoSdh0K', 'text', 'system', 'outbound'],
  ['本地版本', 'fldDaD4p11', 'number', 'system', 'outbound'],
  ['材质', 'fld07XqkSa', 'select', 'collaborative', 'bidirectional'],
  ['退回标记', 'fld0plL3m3', 'select', 'system', 'inbound'],
  ['删除标记', 'flde8PPyUv', 'select', 'system', 'inbound'],
  ['产品图片', 'fld3P918fJ', 'attachment', 'collaborative', 'bidirectional'],
  ['识别结果', 'fldbs6KRTo', 'text', 'ai', 'inbound'],
  ['产品描述', 'fldC8zXAoK', 'text', 'collaborative', 'bidirectional'],
  ['款式', 'fldFx7NIq9', 'select', 'collaborative', 'bidirectional'],
  ['业务提交时间', 'fldhLLWRmd', 'created_at', 'feishu', 'inbound'],
  ['报价员', 'fldj7o0LPU', 'user', 'collaborative', 'bidirectional'],
  ['业务状态', 'fldoc54TXr', 'select', 'system', 'inbound'],
  ['业务员', 'fldrhCV1bN', 'user', 'collaborative', 'bidirectional'],
  ['识别完成时间', 'fldWNfbPEg', 'datetime', 'ai', 'inbound'],
  ['识别状态', 'fldzmt3WU6', 'select', 'ai', 'inbound'],
] as const

async function readBaseQuotes(): Promise<ImportedQuote[]> {
  const { stdout } = await runLarkCli([
    'base', '+record-list',
    '--base-token', baseToken,
    '--table-id', tableId,
    '--limit', '200',
    '--format', 'json',
    '--as', 'user',
  ], { maxBuffer: 8 * 1024 * 1024 })
  const response = parseBaseRecordListResponse(stdout)
  if (!response.ok || response.data.has_more) throw new Error('The quote table read was not complete.')

  const fieldNames = response.data.fields
  return response.data.data.map((row, index) => {
    const fields = Object.fromEntries(fieldNames.map((name, fieldIndex) => [name, row[fieldIndex] ?? null]))
    return {
      recordId: response.data.record_id_list[index]!,
      fields,
      revision: response.data.rev,
      createdAt: typeof fields['业务提交时间'] === 'string' ? fields['业务提交时间'] : null,
    }
  })
}

function quoteStatus(fields: Record<string, unknown>): string {
  const value = Array.isArray(fields['业务状态']) ? fields['业务状态'][0] : fields['业务状态']
  const statusMap: Record<string, string> = {
    业务确认: 'business_confirmation',
    报价审核: 'quote_review',
    审核通过: 'approved',
    退回业务: 'returned',
  }
  return typeof value === 'string' ? (statusMap[value] ?? 'business_confirmation') : 'business_confirmation'
}

async function writeLocalId(recordId: string, localId: string, localVersion: number): Promise<void> {
  const payloadPath = `data/.quote-local-id-${recordId}.json`
  await writeFile(payloadPath, JSON.stringify({ '报价ID': localId, '本地版本': localVersion }), 'utf8')
  try {
    const { stdout } = await runLarkCli([
      'base', '+record-upsert',
      '--base-token', baseToken,
      '--table-id', tableId,
      '--record-id', recordId,
      '--json', `@${payloadPath}`,
      '--format', 'json',
      '--as', 'user',
    ], { maxBuffer: 2 * 1024 * 1024 })
    const response = parseBaseCliEnvelope(stdout)
    if (!response.ok) throw new Error(`Feishu local ID write failed for ${recordId}.`)
  } finally {
    await unlink(payloadPath).catch(() => undefined)
  }
}

const quotes = await readBaseQuotes()
if (quotes.length === 0) throw new Error('The quote table is empty; nothing was imported.')

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.')
const client = new Client({ connectionString: process.env.DATABASE_URL })
await client.connect()

const pendingWrites: Array<{ quoteId: string; recordId: string; revision: number; version: number; idempotencyKey: string }> = []
try {
  await client.query('BEGIN')

  const table = await client.query<{ id: string }>(
    `INSERT INTO feishu_tables (app_token, table_id, table_name, entity_type, sync_scope, source_revision)
     VALUES ($1, $2, $3, 'quote', 'business', $4)
     ON CONFLICT (app_token, table_id) DO UPDATE SET table_name = EXCLUDED.table_name,
       entity_type = EXCLUDED.entity_type, sync_scope = EXCLUDED.sync_scope,
       source_revision = EXCLUDED.source_revision
     RETURNING id`,
    [baseToken, tableId, tableName, quotes[0]!.revision],
  )
  const tableConfigId = table.rows[0]!.id
  for (const [fieldName, fieldId, fieldType, ownership, direction] of fieldMappings) {
    await client.query(
      `INSERT INTO feishu_fields (feishu_table_id, field_id, field_name, field_type, ownership, direction)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (feishu_table_id, field_id) DO UPDATE SET field_name = EXCLUDED.field_name,
         field_type = EXCLUDED.field_type, ownership = EXCLUDED.ownership, direction = EXCLUDED.direction`,
      [tableConfigId, fieldId, fieldName, fieldType, ownership, direction],
    )
  }
  await client.query(
    `INSERT INTO sync_cursors (feishu_table_id, cursor_type, cursor_value, source_revision, status)
     VALUES ($1, 'initial_snapshot', $2, $3, 'completed')
     ON CONFLICT (feishu_table_id, cursor_type) DO UPDATE SET cursor_value = EXCLUDED.cursor_value,
       source_revision = EXCLUDED.source_revision, status = EXCLUDED.status, last_error = NULL`,
    [tableConfigId, String(quotes[0]!.revision), quotes[0]!.revision],
  )

  for (const quote of quotes) {
    const payload = {
      source: { app_token: baseToken, table_id: tableId, record_id: quote.recordId, revision: quote.revision },
      fields: quote.fields,
      recognition: parseRecognitionResult(quote.fields['识别结果']),
    }
    const existing = await client.query<{ id: string; version: number }>(
      'SELECT id, version FROM quotes WHERE feishu_record_id = $1',
      [quote.recordId],
    )
    let quoteId: string
    let version: number
    if (existing.rowCount) {
      quoteId = existing.rows[0]!.id
      version = existing.rows[0]!.version
    } else {
      const inserted = await client.query<{ id: string; version: number }>(
        `INSERT INTO quotes (feishu_record_id, version, status, payload, sync_status, created_at, updated_at)
         VALUES ($1, 1, $2, $3, 'pending', COALESCE($4::timestamptz, now()), COALESCE($4::timestamptz, now()))
         RETURNING id, version`,
        [quote.recordId, quoteStatus(quote.fields), payload, quote.createdAt],
      )
      quoteId = inserted.rows[0]!.id
      version = inserted.rows[0]!.version
      await client.query(
        'INSERT INTO quote_snapshots (quote_id, version, payload) VALUES ($1, $2, $3)',
        [quoteId, version, payload],
      )
    }

    await client.query(
      `INSERT INTO feishu_record_links (entity_type, entity_id, app_token, table_id, record_id, last_seen_revision)
       VALUES ('quote', $1, $2, $3, $4, $5)
       ON CONFLICT (entity_type, entity_id) DO UPDATE SET last_seen_revision = EXCLUDED.last_seen_revision,
         last_event_at = now(), last_sync_error = NULL`,
      [quoteId, baseToken, tableId, quote.recordId, quote.revision],
    )
    const idempotencyKey = `quote:${quoteId}:local-id-version:v1`
    await client.query(
      `INSERT INTO outbox_messages (topic, aggregate_type, aggregate_id, payload, status, idempotency_key)
       VALUES ('feishu.quote.local_id.write', 'quote', $1, $2, 'pending', $3)
       ON CONFLICT DO NOTHING`,
      [quoteId, { table_id: tableId, record_id: quote.recordId, fields: { '报价ID': quoteId, '本地版本': version } }, idempotencyKey],
    )
    pendingWrites.push({ quoteId, recordId: quote.recordId, revision: quote.revision, version, idempotencyKey })
  }
  await client.query('COMMIT')
} catch (error) {
  await client.query('ROLLBACK')
  throw error
}

let currentWrite: { quoteId: string; recordId: string; revision: number; version: number; idempotencyKey: string } | undefined
try {
  for (const write of pendingWrites) {
    currentWrite = write
    await writeLocalId(write.recordId, write.quoteId, write.version)
    await client.query(`UPDATE quotes SET sync_status = 'synced' WHERE id = $1`, [write.quoteId])
    await client.query(
      `UPDATE feishu_record_links SET last_seen_revision = $2, last_event_at = now(), last_sync_error = NULL
       WHERE entity_type = 'quote' AND entity_id = $1`,
      [write.quoteId, write.revision],
    )
    await client.query(
      `UPDATE outbox_messages SET status = 'completed', processed_at = now()
       WHERE idempotency_key = $1`,
      [write.idempotencyKey],
    )
  }
} catch (error) {
  await client.query(
    `UPDATE feishu_record_links SET last_sync_error = $2 WHERE entity_type = 'quote' AND entity_id = $1`,
    [currentWrite?.quoteId, error instanceof Error ? error.message : 'Feishu write failed'],
  )
  throw error
} finally {
  await client.end()
}

console.info(`Imported ${quotes.length} quote records and wrote their local IDs back to the same records.`)
