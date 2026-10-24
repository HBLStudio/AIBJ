-- 月份为行、币种为列；原始汇率表仍为唯一数据来源。
CREATE VIEW currency_exchange_rate_workspace_records AS
SELECT ('00000000-0000-4000-8000-' || to_char(r.effective_month, 'YYYYMM') || '000000')::uuid AS id,
       '汇率维护'::text AS category,
       to_char(r.effective_month, 'YYYY-MM') AS business_id,
       NULL::text AS feishu_record_id,
       count(*)::integer AS source_version,
       'local'::text AS sync_status,
       NULL::text AS last_sync_error,
       jsonb_build_object('fields',
         jsonb_build_object('月份', to_char(r.effective_month, 'YYYY-MM'))
         || jsonb_object_agg(r.currency || '汇率', r.rate_to_rmb)) AS payload,
       min(r.created_at) AS created_at,
       (array_agg(u.feishu_union_id ORDER BY r.created_at, r.id))[1] AS created_by_union_id,
       max(r.created_at) AS updated_at,
       (array_agg(u.feishu_union_id ORDER BY r.created_at DESC, r.id DESC))[1] AS updated_by_union_id,
       NULL::timestamptz AS deleted_at
  FROM currency_exchange_rates r
  LEFT JOIN users u ON u.id = r.created_by
 GROUP BY r.effective_month;
