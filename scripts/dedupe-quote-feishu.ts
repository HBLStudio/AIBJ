import '../shared/load-env.js'
import { Client } from 'pg'
import { loadConfig } from '../shared/config.js'
import { deleteQuoteRecord, findQuoteRecordByLocalId } from '../api/src/feishu-base.js'
import { getTenantAccessToken } from '../api/src/feishu-auth.js'
import { parseFeishuJson } from '../api/src/feishu-json.js'
import { fetchWithTimeout } from '../shared/http.js'

const config = loadConfig()
const localId = 'a15dec0a-b033-48c9-81b7-c043412f6a5f'
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.')
const client = new Client({ connectionString: process.env.DATABASE_URL })
await client.connect()
let keepId: string | undefined
try {
  const linked = await client.query(`SELECT feishu_record_id FROM quotes WHERE id = $1`, [localId])
  keepId = linked.rows[0]?.feishu_record_id
} finally {
  await client.end()
}
if (typeof keepId !== 'string' || keepId.length === 0) {
  throw new Error('feishu_quote_dedupe_keep_record_missing')
}
console.info('keep', keepId)

// list all with this 报价ID via search helper + raw search for multiples
const { tenant_access_token } = await getTenantAccessToken(config)
const baseToken = config.FEISHU_QUOTE_BASE_TOKEN
const tableId = config.FEISHU_QUOTE_TABLE_ID
const response = await fetchWithTimeout(`https://open.feishu.cn/open-apis/bitable/v1/apps/${baseToken}/tables/${tableId}/records/search`, {
  method: 'POST',
  headers: { authorization: `Bearer ${tenant_access_token}`, 'content-type': 'application/json' },
  body: JSON.stringify({
    field_names: ['报价ID', '本地版本', '产品描述'],
    filter: { conjunction: 'and', conditions: [{ field_name: '报价ID', operator: 'is', value: [localId] }] },
  }),
}, config.EXTERNAL_REQUEST_TIMEOUT_MS)
const body = await parseFeishuJson<{ items: unknown[] }>(response, {
  dataObject: true,
  invalidResponseCode: 'feishu_quote_dedupe_invalid_response',
  requestFailedCode: 'feishu_quote_dedupe_search_failed',
})
if (!Array.isArray(body.items)) throw new Error('feishu_quote_dedupe_invalid_items')
if (body.items.length > 400) throw new Error('feishu_quote_dedupe_too_many_matches')
const recordIds = body.items.map((item) => {
  if (!item || typeof item !== 'object' || Array.isArray(item) || typeof (item as Record<string, unknown>).record_id !== 'string') {
    throw new Error('feishu_quote_dedupe_invalid_record')
  }
  const recordId = (item as { record_id: string }).record_id
  if (recordId.length === 0) throw new Error('feishu_quote_dedupe_invalid_record')
  return recordId
})
if (!recordIds.includes(keepId)) throw new Error('feishu_quote_dedupe_keep_record_not_found')
console.info('search', recordIds)

for (const recordId of new Set(recordIds)) {
  if (recordId !== keepId) {
    await deleteQuoteRecord(config, recordId)
    console.info('deleted duplicate', recordId)
  }
}

const one = await findQuoteRecordByLocalId(config, localId)
console.info('remaining', one?.record_id)
