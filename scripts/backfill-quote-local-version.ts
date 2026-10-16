import '../shared/load-env.js'
import { Client } from 'pg'
import { loadConfig } from '../shared/config.js'
import { updateQuoteRecord } from '../api/src/feishu-base.js'

const config = loadConfig()
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required')
const client = new Client({ connectionString: process.env.DATABASE_URL })
await client.connect()
const { rows } = await client.query<{ id: string; version: string | number; feishu_record_id: string }>(
  `SELECT id, version, feishu_record_id
   FROM quotes
   WHERE deleted_at IS NULL AND feishu_record_id IS NOT NULL`,
)
for (const row of rows) {
  const version = Number(row.version)
  await updateQuoteRecord(config, row.feishu_record_id, {
    报价ID: row.id,
    本地版本: version,
  })
  // keep local payload mirror in sync when present
  await client.query(
    `UPDATE quotes
     SET payload = jsonb_set(COALESCE(payload, '{}'::jsonb), '{fields,本地版本}', to_jsonb($2::int), true)
     WHERE id = $1`,
    [row.id, version],
  )
  console.info(`backfilled ${row.feishu_record_id} -> 本地版本=${version}`)
}
await client.end()
console.info(`Done: ${rows.length} quotes`)
