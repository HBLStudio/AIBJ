import 'dotenv/config'
import { randomUUID } from 'node:crypto'
import pg from 'pg'

const client = new pg.Client({ connectionString: process.env.DATABASE_URL })
const seedBatch = '2026-10-21-assignment-ui-10'
const testUserUnionId = process.env.AIBJ_TEST_USER_UNION_ID?.trim()
if (!testUserUnionId) throw new Error('AIBJ_TEST_USER_UNION_ID is required to seed visible test orders')
const statuses = ['待指派跟单员', '待指派跟单员', '待指派跟单员', '待指派跟单员', '待提交CAD', '待提交CAD', '待确认CAD', '待确认供应商', '工费确认中', '待合同下单']

await client.connect()
try {
  const testUser = await client.query<{ id: string }>(
    'SELECT id FROM users WHERE feishu_union_id = $1 AND is_active = true',
    [testUserUnionId],
  )
  if (testUser.rowCount !== 1) throw new Error('AIBJ_TEST_USER_UNION_ID must identify one active local user')
  const existing = await client.query<{ sku: string }>(
    `SELECT sku FROM production_orders
     WHERE payload->>'origin' = 'test' AND payload->>'seedBatch' = $1 AND deleted_at IS NULL`,
    [seedBatch],
  )
  const existingSkus = new Set(existing.rows.map((row) => row.sku))
  await client.query('BEGIN')
  await client.query(
    `UPDATE production_orders
        SET salesperson_union_id = $2,
            handler_union_id = $2,
            created_by = $3,
            payload = payload || jsonb_build_object('salespersonUnionId', $2, 'handlerId', $2)
      WHERE payload->>'origin' = 'test' AND payload->>'seedBatch' = $1 AND deleted_at IS NULL`,
    [seedBatch, testUserUnionId, testUser.rows[0].id],
  )
  for (const [index, workflowStatus] of statuses.entries()) {
      const sku = `TEST-ASSIGN-${String(index + 1).padStart(2, '0')}`
      if (existingSkus.has(sku)) continue
      const payload = {
        origin: 'test', productionFlow: 'local', seedBatch, sku,
        salespersonUnionId: testUserUnionId, handlerId: testUserUnionId,
        productionRequirements: `业务指派跟单测试 ${index + 1}`, orderType: ['样品'],
        urgency: '正常交期', orderQuantity: 1, productImages: [], cadImages: [],
      }
      await client.query(
        `INSERT INTO production_orders
          (id, quote_id, quote_version, created_by, handler_union_id, payload, create_method,
           salesperson_union_id, sku, order_type, workflow_status, sync_status)
         VALUES ($1, NULL, NULL, NULL, $5, $2, 'manual', $5, $3, '样品', $4, 'synced')`,
        [randomUUID(), payload, sku, workflowStatus, testUserUnionId],
      )
  }
  await client.query('COMMIT')
  const verification = await client.query<{ workflow_status: string; count: string }>(
    `SELECT workflow_status, COUNT(*)::text AS count FROM production_orders
     WHERE payload->>'origin' = 'test' AND payload->>'seedBatch' = $1 AND deleted_at IS NULL
     GROUP BY workflow_status ORDER BY workflow_status`,
    [seedBatch],
  )
  const total = verification.rows.reduce((sum, row) => sum + Number(row.count), 0)
  if (total !== statuses.length) throw new Error(`Expected ${statuses.length} seeded test orders, found ${total}`)
  const workspaceTotal = await client.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM production_orders WHERE payload->>'origin' = 'test'`,
  )
  console.log(JSON.stringify({ createdOrVerified: total, allTestOrders: Number(workspaceTotal.rows[0]?.count ?? 0), byStatus: verification.rows }, null, 2))
} catch (error) {
  await client.query('ROLLBACK').catch(() => undefined)
  throw error
} finally {
  await client.end()
}
