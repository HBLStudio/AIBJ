import '../shared/load-env.js'
import { Client } from 'pg'
import { parseBaseRecordListResponse } from '../shared/base-cli.js'
import { loadConfig } from '../shared/config.js'
import { runLarkCli } from '../shared/lark-cli.js'
import { parseQuotePayload } from '../api/src/quote-payload.js'

const config = loadConfig()
const baseToken = config.FEISHU_QUOTE_BASE_TOKEN
const tableId = config.FEISHU_QUOTE_TABLE_ID
if (!baseToken || !tableId) throw new Error('FEISHU_QUOTE_BASE_NOT_CONFIGURED')
const statusFieldId = 'fldoc54TXr'
const statusMap: Record<string, string> = {
  业务确认: 'business_confirmation',
  报价审核: 'quote_review',
  审核通过: 'approved',
  退回业务: 'returned',
}

const { stdout } = await runLarkCli([
  'base', '+record-list', '--base-token', baseToken, '--table-id', tableId,
  '--field-id', statusFieldId, '--limit', '200', '--format', 'json', '--as', 'user',
], { maxBuffer: 2 * 1024 * 1024 })
const response = parseBaseRecordListResponse(stdout)
if (!response.ok || response.data.has_more) throw new Error('The quote status read was not complete.')

const statuses = response.data.record_id_list.map((recordId, index) => {
  const cell = response.data.data[index]?.[0]
  const name = Array.isArray(cell) ? cell[0] : null
  if (typeof name !== 'string' || !statusMap[name]) throw new Error(`Record ${recordId} has no valid business status.`)
  return { recordId, name, status: statusMap[name]! }
})

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.')
const client = new Client({ connectionString: process.env.DATABASE_URL })
await client.connect()
let changed = 0
try {
  await client.query('BEGIN')
  for (const item of statuses) {
    const current = await client.query<{ id: string; version: number; status: string; payload: Record<string, unknown> }>(
      'SELECT id, version, status, payload FROM quotes WHERE feishu_record_id = $1 FOR UPDATE',
      [item.recordId],
    )
    if (!current.rowCount) continue
    const row = current.rows[0]!
    const payload = parseQuotePayload(row.payload)
    payload.source = { ...(payload.source && typeof payload.source === 'object' && !Array.isArray(payload.source) ? payload.source : {}), revision: response.data.rev }
    payload.fields = { ...payload.fields, 业务状态: [item.name] }
    if (row.status !== item.status) {
      const nextVersion = Number(row.version) + 1
      await client.query(
        `UPDATE quotes SET status = $2, version = $3, payload = $4, sync_status = 'synced', updated_at = now()
         WHERE id = $1`,
        [row.id, item.status, nextVersion, payload],
      )
      await client.query(
        'INSERT INTO quote_snapshots (quote_id, version, payload) VALUES ($1, $2, $3)',
        [row.id, nextVersion, payload],
      )
      await client.query(
        `INSERT INTO audit_logs (action, entity_type, entity_id, before_value, after_value, source)
         VALUES ('quote.status.sync', 'quote', $1, $2, $3, 'feishu_initial_reconcile')`,
        [row.id, { status: row.status }, { status: item.status }],
      )
      changed += 1
    }
    await client.query(
      `UPDATE feishu_record_links SET last_seen_revision = $2, last_event_at = now(), last_sync_error = NULL
       WHERE entity_type = 'quote' AND entity_id = $1`,
      [row.id, response.data.rev],
    )
  }
  await client.query('COMMIT')
} catch (error) {
  await client.query('ROLLBACK')
  throw error
} finally {
  await client.end()
}

console.info(`Synchronized ${changed} quote status values from Base.`)
