import '../shared/load-env.js'
import { Pool } from 'pg'
import { parseBaseRecordListResponse } from '../shared/base-cli.js'
import { loadConfig } from '../shared/config.js'
import { runLarkCli } from '../shared/lark-cli.js'
import { syncNewQuoteFromFeishu } from '../api/src/new-quote-sync.js'

const config = loadConfig()
const baseToken = config.FEISHU_LABOR_CONTRACT_BASE_TOKEN
const tableId = config.FEISHU_NEW_QUOTE_TABLE_ID
if (!baseToken || !tableId) throw new Error('FEISHU_LABOR_CONTRACT_BASE_NOT_CONFIGURED')
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.')

const { stdout } = await runLarkCli([
  'base', '+record-list', '--base-token', baseToken, '--table-id', tableId,
  '--limit', '200', '--format', 'json', '--as', 'user',
], { maxBuffer: 8 * 1024 * 1024 })
const response = parseBaseRecordListResponse(stdout)
if (!response.ok || response.data.has_more) throw new Error('The labor-contract table read was not complete.')

const pool = new Pool({ connectionString: process.env.DATABASE_URL })
try {
  for (const recordId of response.data.record_id_list) {
    await syncNewQuoteFromFeishu(pool, config, recordId, String(response.data.rev))
  }
} finally {
  await pool.end()
}
console.info(`Imported ${response.data.record_id_list.length} labor-contract records at revision ${response.data.rev}.`)
