import '../shared/load-env.js'
import { createDbPool } from '../shared/db.js'
import { loadConfig } from '../shared/config.js'
import { syncQuoteFromFeishu } from '../api/src/quote-store.js'

const config = loadConfig()
const pool = createDbPool(config.DATABASE_URL!, 2)
await syncQuoteFromFeishu(pool, config, 'recvsZ9YYrwsXj')
const { rows } = await pool.query(`
  SELECT payload->'fields'->>'识别状态' AS status,
         left(payload->'fields'->>'识别结果', 200) AS result,
         version, updated_at
  FROM quotes WHERE feishu_record_id = 'recvsZ9YYrwsXj'
`)
console.log(JSON.stringify(rows[0], null, 2))
await pool.end()
