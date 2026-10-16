CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS quotes_payload_gin_idx
  ON quotes USING GIN (payload jsonb_path_ops);

-- CONCAT_WS is STABLE, so it cannot be used in an index expression.
-- || / COALESCE / LOWER are IMMUTABLE and still support LIKE '%term%' via pg_trgm.
CREATE INDEX IF NOT EXISTS quotes_list_search_trgm_idx
  ON quotes USING GIN ((
    LOWER(
      COALESCE(id::text, '') || ' ' ||
      COALESCE(feishu_record_id, '') || ' ' ||
      COALESCE(payload #>> '{fields,SKU}', '') || ' ' ||
      COALESCE(payload #>> '{fields,客户名称}', '') || ' ' ||
      COALESCE(payload #>> '{fields,产品描述}', '') || ' ' ||
      COALESCE(payload #>> '{fields,款式}', '') || ' ' ||
      COALESCE(payload #>> '{fields,材质}', '') || ' ' ||
      COALESCE(COALESCE(payload #>> '{fields,业务员,0,name}', payload #>> '{fields,业务员}'), '')
    )
  ) gin_trgm_ops);

CREATE INDEX IF NOT EXISTS quotes_sku_expr_idx
  ON quotes ((payload #>> '{fields,SKU}'));

CREATE INDEX IF NOT EXISTS quotes_customer_expr_idx
  ON quotes ((payload #>> '{fields,客户名称}'));

CREATE INDEX IF NOT EXISTS quotes_material_expr_idx
  ON quotes ((payload #>> '{fields,材质}'));

CREATE INDEX IF NOT EXISTS quotes_salesperson_expr_idx
  ON quotes ((COALESCE(payload #>> '{fields,业务员,0,name}', payload #>> '{fields,业务员}')));

CREATE INDEX IF NOT EXISTS production_quotes_payload_gin_idx
  ON production_quotes USING GIN (payload jsonb_path_ops);

CREATE INDEX IF NOT EXISTS production_quotes_fields_trgm_idx
  ON production_quotes USING GIN (((payload -> 'fields')::text) gin_trgm_ops);

CREATE INDEX IF NOT EXISTS reference_records_payload_gin_idx
  ON reference_records USING GIN (payload jsonb_path_ops);

CREATE INDEX IF NOT EXISTS reference_records_fields_trgm_idx
  ON reference_records USING GIN (((payload -> 'fields')::text) gin_trgm_ops);
