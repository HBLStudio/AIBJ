import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { productionWorkspaceVisibleSql } from '../../shared/production-workspace-views.js'
import { applyProductionVisibility, getProductionWorkspaceRoles, hasProductionWorkspaceAccess } from './production-order-access.js'
import { productionBusinessSkuSql } from './production-order-list-query.js'

type ContextSession = { userId: string | null; unionId: string; actingAsRole?: string | null; grayEnabled?: boolean }
export type ProductionNotificationContext = { fields: Array<{ label: string; value: string }> }

// Use only business SKU: follower SKU may still be hidden from the recipient before procurement.
export async function loadProductionNotificationContexts(pool: Pool, config: AppConfig, recipient: string, ids: string[], session?: ContextSession) {
  const contexts = new Map<string, ProductionNotificationContext>()
  const validIds = [...new Set(ids.filter(id => /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)))]
  if (!validIds.length) return contexts
  if (!session) {
    const user = await pool.query<{ id: string; gray_enabled: boolean }>(
      'SELECT id, gray_enabled FROM users WHERE feishu_union_id = $1 AND is_active = true', [recipient])
    if (!user.rows[0]?.id) return contexts
    session = { userId: user.rows[0].id, unionId: recipient, grayEnabled: user.rows[0].gray_enabled }
  }
  const roles = await getProductionWorkspaceRoles(pool, session)
  if (!hasProductionWorkspaceAccess(roles)) return contexts
  const values: Array<string | number | string[]> = [validIds]
  const conditions = ['po.id = ANY($1::uuid[])', 'po.deleted_at IS NULL', productionWorkspaceVisibleSql('po', config.PRODUCTION_WORKSPACE_TEST_ONLY)]
  applyProductionVisibility(conditions, values, roles, recipient)
  const result = await pool.query<{ id: string; business_sku: string | null; order_type: string | null }>(
    `SELECT po.id, ${productionBusinessSkuSql} AS business_sku,
       COALESCE(NULLIF(po.order_type, ''), CASE
         WHEN po.payload->'orderType' @> '"大货"'::jsonb OR po.payload->'orderType' @> '["大货"]'::jsonb THEN '大货'
         WHEN po.payload->'orderType' @> '"样品"'::jsonb OR po.payload->'orderType' @> '["样品"]'::jsonb THEN '样品'
       END) AS order_type
     FROM production_orders po LEFT JOIN quotes q ON q.id = po.quote_id
     WHERE ${conditions.join(' AND ')}`, values)
  for (const row of result.rows) {
    const fields = [{ label: '业务 SKU', value: row.business_sku?.trim() || '未填写' }]
    if (row.order_type?.trim()) fields.push({ label: '订单类型', value: row.order_type.trim() })
    contexts.set(row.id, { fields })
  }
  return contexts
}
