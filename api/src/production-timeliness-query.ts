/** Use the selected production order and its unique related records. */
export const productionTimelinessEventsSql = `(
  SELECT COALESCE(json_agg(json_build_object(
    'action', event.action,
    'createdAt', event.created_at,
    'beforeStatus', event.before_value->>'status',
    'afterStatus', COALESCE(event.after_value->>'workflow_status', event.after_value->>'status'),
    'cadResult', COALESCE(event.after_value->>'cad_result', event.after_value->>'cadResult'),
    'sampleResult', COALESCE(event.after_value->>'sample_result', event.after_value->>'sampleResult'),
    'remakeResult', COALESCE(event.after_value->>'remake_result', event.after_value->>'remakeResult'),
    'skipsLabor', CASE event.after_value->>'skipLaborConfirmation' WHEN 'true' THEN true WHEN 'false' THEN false END,
    'skipsProductImages', event.after_value->>'needsProductImages' = 'false'
  ) ORDER BY event.created_at, event.id), '[]'::json)
  FROM (
    SELECT a.id, a.action, a.created_at, a.before_value, a.after_value
      FROM audit_logs a
     WHERE a.entity_type = 'production_order' AND a.entity_id = po.id
       AND split_part(a.action, ':', 1) IN (
         'production_order.return_to_step', 'production_order.withdraw_submission',
         'production_order.contract_return_modification', 'production_order.contract_update_labor',
         'production_order.submit_cad', 'production_order.confirm_cad', 'production_order.confirm_supplier',
         'production_order.submit_sample_photos', 'production_order.confirm_sample', 'production_order.confirm_remake',
         'production_order.return_to_product_media', 'production_order.resubmit'
       )
    UNION ALL
    SELECT a.id, a.action, a.created_at, a.before_value, a.after_value
      FROM audit_logs a
     WHERE a.entity_type = 'labor_fee_confirmation'
       AND a.entity_id = (SELECT (array_agg(l.id))[1] FROM labor_fee_confirmations l
                           WHERE l.production_quote_id = current_pq.id AND l.deleted_at IS NULL HAVING count(*) = 1)
       AND a.action IN ('labor.return_to_follower', 'labor.update_labor', 'labor.withdraw_approval')
    UNION ALL
    SELECT a.id, a.action, a.created_at, a.before_value, a.after_value
      FROM audit_logs a
     WHERE a.entity_type = 'supplier_contract'
       AND a.entity_id = (SELECT (array_agg(c.id))[1] FROM supplier_contracts c
                           WHERE c.production_quote_id = current_pq.id AND c.deleted_at IS NULL HAVING count(*) = 1)
       AND a.action = 'contract.export'
       AND a.before_value->>'status' IN ('未下发', '已变更') AND a.after_value->>'status' = '已下发'
  ) event)`
