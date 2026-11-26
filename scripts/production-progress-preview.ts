import '../shared/load-env.js'
import fs from 'node:fs/promises'
import path from 'node:path'
import { loadConfig } from '../shared/config.js'
import { createDbPool } from '../shared/db.js'
import { buildProgressWorkbook } from '../api/src/production-progress-workbook.js'
import { loadProgressRows, progressOpenSql, progressQuoteJoinSql } from '../api/src/production-progress-query.js'
import { progressDate } from '../api/src/production-progress-rules.js'
import { productionFollowerSkuSql } from '../api/src/production-order-list-query.js'

// Read-only operator preview after schema migration; no schedule, queue or IM calls.
const config = loadConfig()
if (!config.DATABASE_URL || !config.PRODUCTION_PROGRESS_REQUIREMENTS_SOURCE) throw new Error('请先配置数据库及已确认的生产要求来源')
const output = path.resolve(process.argv[2] ?? 'output/production-progress-preview')
await fs.mkdir(output, { recursive: true })
const pool = createDbPool(config.DATABASE_URL, 1)
const client = await pool.connect()
try {
  await client.query('BEGIN READ ONLY')
  const date = progressDate()
  const rows = await loadProgressRows(client, date, config.PRODUCTION_PROGRESS_REQUIREMENTS_SOURCE)
  const missing = await client.query<{ number: string; sku: string; follower: string }>(`SELECT b.business_id AS number,
      ${productionFollowerSkuSql} AS sku, COALESCE(follower.name, '') AS follower
    FROM production_orders po ${progressQuoteJoinSql}
    LEFT JOIN production_progress_starts ps ON ps.production_order_id=po.id
    LEFT JOIN business_record_ids b ON b.module='production' AND b.record_id=po.id
    LEFT JOIN users follower ON follower.feishu_union_id=COALESCE(po.handler_union_id, NULLIF(po.payload->>'handlerId', ''))
    WHERE ${progressOpenSql} AND ps.source='missing'
      AND po.workflow_status IN ('待提交样品图','待寄回样品','待确认样品','待重新做判断')
    ORDER BY follower.name, b.business_id`)
  await client.query('COMMIT')
  const workbook = path.join(output, `生产进度提醒预览_${date}.xlsx`)
  await fs.writeFile(workbook, await buildProgressWorkbook(date, rows))
  const review = ['# 生产进度提醒待核查', '', `统计日期：${date}（北京时间）。缺少可信起点的单据不混入正式提醒，共${missing.rows.length}条。`, '',
    ...missing.rows.map(row => `- 生产单：${row.number || '未取得编号'}；跟单SKU：${row.sku || '未填写'}；跟单员：${row.follower || '未指派'}。`)].join('\n')
  await fs.writeFile(path.join(output, '起点待核查.md'), review)
  console.log(JSON.stringify({ 统计日期: date, 达到提醒条件: rows.length, 起点待核查: missing.rows.length, 已生成预览: workbook, 已发送消息: 0 }))
} catch (error) { await client.query('ROLLBACK').catch(() => undefined); throw error }
finally { client.release(); await pool.end() }
