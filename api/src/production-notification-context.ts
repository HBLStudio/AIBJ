import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { productionWorkspaceVisibleSql } from '../../shared/production-workspace-views.js'
import { applyProductionVisibility, getProductionWorkspaceRoles, hasProductionWorkspaceAccess } from './production-order-access.js'
import { productionBusinessSkuSql, productionFollowerSkuSql, productionListFromSqlFor } from './production-order-list-query.js'

type ContextSession = { userId: string | null; unionId: string; actingAsRole?: string | null; grayEnabled?: boolean }
type ProductionNotice = { id: string; entity_id: string | null; notification_type: string; title: string }
export type ProductionNotificationContext = { fields: Array<{ label: string; value: string }> }

function usesFinalSku(notice: ProductionNotice) {
  return notice.notification_type === 'production.submit_sample_photos'
    && (notice.title === '样品待业务确认' || notice.title === '大货待业务确认')
}

export async function loadProductionNotificationContexts(pool: Pool, config: AppConfig, recipient: string, notices: ProductionNotice[], session?: ContextSession) {
  const contexts = new Map<string, ProductionNotificationContext>()
  const productionNotices = notices.filter((notice): notice is ProductionNotice & { entity_id: string } =>
    notice.notification_type.startsWith('production.') && typeof notice.entity_id === 'string'
    && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(notice.entity_id))
  const validIds = [...new Set(productionNotices.map(notice => notice.entity_id))]
  if (!validIds.length) return contexts
  if (!session) {
    const user = await pool.query<{ id: string; gray_enabled: boolean }>(
      'SELECT id, gray_enabled FROM users WHERE feishu_union_id = $1 AND is_active = true', [recipient])
    if (!user.rows[0]?.id) return contexts
    session = { userId: user.rows[0].id, unionId: recipient, grayEnabled: true }
  }
  const roles = await getProductionWorkspaceRoles(pool, session)
  if (!hasProductionWorkspaceAccess(roles)) return contexts
  const values: Array<string | number | string[]> = [validIds]
  const conditions = ['po.id = ANY($1::uuid[])', 'po.deleted_at IS NULL', productionWorkspaceVisibleSql('po', config.PRODUCTION_WORKSPACE_TEST_ONLY)]
  applyProductionVisibility(conditions, values, roles, recipient)
  const finalSkuIds = [...new Set(productionNotices.filter(usesFinalSku).map(notice => notice.entity_id))]
  // The list releases the follower SKU to sales after the current contract has been issued.
  const finalSkuSql = finalSkuIds.length
    ? `CASE WHEN po.id = ANY($${values.push(finalSkuIds)}::uuid[]) AND current_pq.contract_status IN ('已下发', '已变更') THEN ${productionFollowerSkuSql} END`
    : 'NULL'
  const result = await pool.query<{ id: string; business_sku: string | null; final_sku: string | null; order_type: string | null }>(
    `SELECT po.id, ${productionBusinessSkuSql} AS business_sku, ${finalSkuSql} AS final_sku,
       COALESCE(NULLIF(po.order_type, ''), CASE
         WHEN po.payload->'orderType' @> '"大货"'::jsonb OR po.payload->'orderType' @> '["大货"]'::jsonb THEN '大货'
         WHEN po.payload->'orderType' @> '"样品"'::jsonb OR po.payload->'orderType' @> '["样品"]'::jsonb THEN '样品'
       END) AS order_type
     FROM ${productionListFromSqlFor(`${productionBusinessSkuSql} ${finalSkuSql}`)}
     WHERE ${conditions.join(' AND ')}`, values)
  const rowsById = new Map(result.rows.map(row => [row.id, row]))
  for (const notice of productionNotices) {
    const row = rowsById.get(notice.entity_id)
    if (!row) continue
    const fields = usesFinalSku(notice) && row.final_sku != null
      ? [{ label: '最终 SKU', value: row.final_sku.trim() || '未填写' }]
      : [{ label: '业务 SKU', value: row.business_sku?.trim() || '未填写' }]
    if (row.order_type?.trim()) fields.push({ label: '订单类型', value: row.order_type.trim() })
    contexts.set(notice.id, { fields })
  }
  return contexts
}
