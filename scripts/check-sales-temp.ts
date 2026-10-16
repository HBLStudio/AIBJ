import '../shared/load-env.js'
import pg from 'pg'
const client = new pg.Client({ connectionString: process.env.DATABASE_URL })
await client.connect()
const result = await client.query(
  "select feishu_record_id, payload->'fields'->'业务员' as salesperson, left(coalesce(payload->'fields'->>'产品描述',''), 40) as description, payload->'fields'->>'识别状态' as recognition from quotes where deleted_at is null order by updated_at desc",
)
console.log(JSON.stringify(result.rows, null, 2))
await client.end()
