UPDATE production_quotes pq
SET payload = jsonb_set(
      jsonb_set(
        COALESCE(pq.payload, '{}'::jsonb),
        '{fields}',
        COALESCE(pq.payload -> 'fields', '{}'::jsonb),
        true
      ),
      ARRAY['fields', '老板已确认的时间'],
      to_jsonb((extract(epoch FROM approved.approved_at) * 1000)::bigint),
      true
    )
FROM (
  SELECT DISTINCT ON (l.production_quote_id)
         l.production_quote_id,
         a.created_at AS approved_at
    FROM labor_fee_confirmations l
    JOIN audit_logs a ON a.entity_id = l.id
   WHERE a.entity_type = 'labor_fee_confirmation'
     AND a.action = 'labor.approve'
     AND l.deleted_at IS NULL
   ORDER BY l.production_quote_id, a.created_at DESC
) approved
WHERE pq.id = approved.production_quote_id
  AND pq.deleted_at IS NULL
  AND pq.labor_status = '审核通过'
  AND jsonb_typeof(pq.payload -> 'fields' -> '老板已确认的时间') IS DISTINCT FROM 'number'
  AND COALESCE(pq.payload #>> ARRAY['fields', '老板已确认的时间'], '') = '';
