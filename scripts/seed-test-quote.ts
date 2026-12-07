import 'dotenv/config'
import { randomUUID } from 'node:crypto'
import { Client } from 'pg'

const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) throw new Error('DATABASE_URL is required')

const marker = '尚达 PCM 材质款式联动测试报价'
const client = new Client({ connectionString: databaseUrl })
const detailGroups = [
  '链条明细', '配件明细', '石头明细', '链条电镀费', '倒模电镀费', '焊接费',
  '利润', '其他费', '石位链工费', '镶工费', '版费', '执抛费', '胚底费', '珍珠费', '倒模费',
]

await client.connect()
try {
  const existing = await client.query<{ id: string }>(
    `SELECT id FROM quotes
     WHERE deleted_at IS NULL AND payload #>> '{fields,产品描述}' = $1
     LIMIT 1`,
    [marker],
  )
  if (existing.rows[0]) {
    console.log(`测试报价已存在: ${existing.rows[0].id}`)
    process.exitCode = 0
  } else {
    const quoteId = randomUUID()
    const payload = {
      fields: {
        产品描述: marker,
        材质: 'S925',
        款式: '套链（链条+吊坠）',
        报价ID: quoteId,
        本地版本: 1,
        识别状态: '识别成功',
        识别结果: JSON.stringify({ 规格: '测试规格', 品质要求: '普通品质', 倒模重量: '1g' }),
      },
    }
    const rows = detailGroups.map((groupKey) => ({
      id: randomUUID(),
      groupKey,
      sourceType: 'custom',
      auxiliaryInfo: `测试明细 - ${groupKey}`,
      unitPrice: '1',
      quantity: '1',
      subtotal: '1',
      note: '用于核对材质和款式联动',
    }))
    await client.query('BEGIN')
    await client.query(
      `INSERT INTO quotes (id, status, payload, sync_status)
       VALUES ($1, 'business_confirmation', $2, 'synced')`,
      [quoteId, payload],
    )
    await client.query(
      `INSERT INTO quote_snapshots (quote_id, version, payload) VALUES ($1, 1, $2)
       ON CONFLICT (quote_id, version) DO NOTHING`,
      [quoteId, payload],
    )
    await client.query(
      `INSERT INTO quote_detail_sets (quote_id, version, rows)
       VALUES ($1, 1, $2)`,
      [quoteId, JSON.stringify(rows)],
    )
    await client.query('COMMIT')
    console.log(`已创建测试报价: ${quoteId}`)
  }
} catch (error) {
  await client.query('ROLLBACK').catch(() => undefined)
  throw error
} finally {
  await client.end()
}
