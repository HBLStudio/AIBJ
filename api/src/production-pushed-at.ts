/** The latest committed workflow event, independent of edits and notification delivery.
 * Use the same unique current quote as the list; never borrow another order's history.
 * Missing historical events deliberately stay null instead of inventing a timestamp.
 */
export const productionPushedAtSql = 'GREATEST(production_push_order.created_at, production_push_quote.created_at)'

// Aggregate each history source once, rather than scanning all related records
// separately for every production order before sorting/paginating.
export const productionPushTimeJoinsSql = `LEFT JOIN (
  SELECT a.entity_id, MAX(a.created_at) AS created_at
    FROM audit_logs a
   WHERE a.entity_type = 'production_order'
     AND (a.action IN (
       'production_order.create', 'production_order.create_manual', 'production_order.manual_create',
       'production_order.confirm_order', 'production_order.submit_cad', 'production_order.confirm_cad',
       'production_order.confirm_supplier', 'production_order.withdraw_submission', 'production_order.return_to_step',
       'production_order.submit_mold_photos', 'production_order.confirm_mold',
       'production_order.submit_sample_photos', 'production_order.confirm_sample',
       'production_order.confirm_remake', 'production_order.void', 'production_order.confirm_void',
       'production_order.mark_shipped'
     ) OR (a.action = 'production_order.save_handler'
       AND a.before_value->>'handler_union_id' IS DISTINCT FROM a.after_value->>'handler_union_id'))
   GROUP BY a.entity_id
) production_push_order ON production_push_order.entity_id = po.id
LEFT JOIN (
  SELECT node_event.production_quote_id, MAX(node_event.created_at) AS created_at
  FROM (
  SELECT l.production_quote_id, a.created_at
    FROM labor_fee_confirmations l
    JOIN audit_logs a ON a.entity_type = 'labor_fee_confirmation' AND a.entity_id = l.id
   WHERE a.action LIKE 'labor.%'
     AND a.after_value->>'status' IS NOT NULL
     AND a.before_value->>'status' IS DISTINCT FROM a.after_value->>'status'
  UNION ALL
  SELECT c.production_quote_id, a.created_at
    FROM supplier_contracts c
    JOIN audit_logs a ON a.entity_type = 'supplier_contract' AND a.entity_id = c.id
   WHERE a.action LIKE 'contract.%'
     AND a.after_value->>'status' IS NOT NULL
     AND a.before_value->>'status' IS DISTINCT FROM a.after_value->>'status'
  ) node_event
  GROUP BY node_event.production_quote_id
) production_push_quote ON production_push_quote.production_quote_id = current_pq.id`

export const productionDefaultOrderSql = 'pushed_at DESC NULLS LAST, po.created_at DESC, po.id DESC'
