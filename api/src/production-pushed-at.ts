/** First committed completion of the assignment workflow, never a person-selection draft.
 * The retained column key preserves saved layouts and filters. No timestamp fallback is invented.
 */
export const productionPushedAtSql = 'production_push_order.created_at'

// Aggregate once before filtering, sorting and pagination. Later workflow events cannot refresh MIN.
export const productionPushTimeJoinsSql = `LEFT JOIN (
  SELECT a.entity_id, MIN(a.created_at) AS created_at
    FROM audit_logs a
   WHERE a.entity_type = 'production_order'
     AND (
       (a.action = 'production_order.confirm_order'
         AND a.before_value->>'status' = '待指派跟单员'
         AND a.after_value->>'workflow_status' IN ('待提交CAD', '待确认CAD', '待确认供应商')
         AND NULLIF(BTRIM(a.after_value->>'handler_union_id'), '') IS NOT NULL)
       OR (a.action IN ('production_order.create', 'production_order.create_manual', 'production_order.manual_create')
         AND (a.after_value->>'assignmentCompleted' = 'true'
           OR (a.after_value #>> '{payload,designSourceSync}' = 'true'
             AND NULLIF(BTRIM(a.after_value #>> '{payload,handlerId}'), '') IS NOT NULL)))
       OR (a.action = 'production_order.save_handler'
         AND a.before_value->>'workflow_status' = '待指派跟单员'
         AND a.after_value->>'workflow_status' IN ('待提交CAD', '待确认CAD', '待确认供应商')
         AND NULLIF(BTRIM(a.after_value->>'handler_union_id'), '') IS NOT NULL)
     )
   GROUP BY a.entity_id
) production_push_order ON production_push_order.entity_id = po.id`

export const productionDefaultOrderSql = 'po.created_at DESC, po.id DESC'
export const productionFollowerOrderSql = 'pushed_at DESC NULLS LAST, po.created_at DESC, po.id DESC'

/** Explicit working identities are already reduced by the permission layer.
 * Mixed owner/admin identities use creation order until the follower identity is selected.
 * Personal views keep manual sorting; unsorted personal views use neutral creation order.
 */
export function productionRoleDefaultOrderSql(roles: ReadonlySet<string>, personalView = false) {
  return !personalView && roles.size === 1 && roles.has('order_follower')
    ? productionFollowerOrderSql : productionDefaultOrderSql
}
