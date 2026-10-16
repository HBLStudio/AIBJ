ALTER TABLE production_orders
  ADD COLUMN IF NOT EXISTS create_method text NOT NULL DEFAULT 'quote_system',
  ADD COLUMN IF NOT EXISTS salesperson_union_id text,
  ADD COLUMN IF NOT EXISTS sku text,
  ADD COLUMN IF NOT EXISTS order_type text,
  ADD COLUMN IF NOT EXISTS cad_result text,
  ADD COLUMN IF NOT EXISTS cad_confirmed_at timestamptz,
  ADD COLUMN IF NOT EXISTS sample_result text,
  ADD COLUMN IF NOT EXISTS sample_confirmed_at timestamptz,
  ADD COLUMN IF NOT EXISTS sample_returned_at timestamptz,
  ADD COLUMN IF NOT EXISTS remake_result text,
  ADD COLUMN IF NOT EXISTS shipped text,
  ADD COLUMN IF NOT EXISTS void_status text,
  ADD COLUMN IF NOT EXISTS void_confirmed_at timestamptz,
  ADD COLUMN IF NOT EXISTS source_production_order_id uuid REFERENCES production_orders(id),
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

ALTER TABLE production_orders
  ADD CONSTRAINT production_orders_create_method_check
    CHECK (create_method IN ('quote_system', 'manual', 'excel', 'price_increase')),
  ADD CONSTRAINT production_orders_order_type_check
    CHECK (order_type IS NULL OR order_type IN ('样品', '大货')),
  ADD CONSTRAINT production_orders_cad_result_check
    CHECK (cad_result IS NULL OR cad_result IN ('可生产', '重画', '作废')),
  ADD CONSTRAINT production_orders_sample_result_check
    CHECK (sample_result IS NULL OR sample_result IN ('入库发货', '确认做大货', '重新做')),
  ADD CONSTRAINT production_orders_remake_result_check
    CHECK (remake_result IS NULL OR remake_result IN ('可以重新提供样品', '确认退货')),
  ADD CONSTRAINT production_orders_shipped_check
    CHECK (shipped IS NULL OR shipped IN ('已发货', '未发货')),
  ADD CONSTRAINT production_orders_void_status_check
    CHECK (void_status IS NULL OR void_status IN ('作废'));

UPDATE production_orders
   SET create_method = 'excel'
 WHERE payload->>'origin' IN ('design_dev', 'quoter')
   AND create_method IS DISTINCT FROM 'excel';

UPDATE production_orders
   SET create_method = 'quote_system'
 WHERE quote_id IS NOT NULL
   AND payload->>'origin' IS DISTINCT FROM 'design_dev'
   AND payload->>'origin' IS DISTINCT FROM 'quoter'
   AND create_method IS DISTINCT FROM 'quote_system';

UPDATE production_orders po
   SET salesperson_union_id = u.feishu_union_id
  FROM users u
 WHERE po.created_by = u.id
   AND po.salesperson_union_id IS NULL
   AND u.feishu_union_id IS NOT NULL
   AND u.feishu_union_id NOT LIKE 'ou_%';

UPDATE production_orders
   SET sku = NULLIF(BTRIM(payload->>'sku'), '')
 WHERE sku IS NULL;

UPDATE production_orders
   SET order_type = CASE
     WHEN payload->'orderType' @> '"大货"'::jsonb OR payload->'orderType' @> '["大货"]'::jsonb THEN '大货'
     WHEN payload->'orderType' @> '"样品"'::jsonb OR payload->'orderType' @> '["样品"]'::jsonb THEN '样品'
     ELSE order_type
   END
 WHERE order_type IS NULL;

INSERT INTO permission_policies (workspace, role_code, action_key, effect, is_published)
SELECT source.workspace, source.role_code, source.action_key, source.effect, source.is_published
FROM (VALUES
  ('production', 'super_admin', 'workspace.access', 'allow', true),
  ('production', 'sales', 'workspace.access', 'allow', true)
) AS source(workspace, role_code, action_key, effect, is_published)
WHERE NOT EXISTS (
  SELECT 1 FROM permission_policies existing
  WHERE existing.workspace = source.workspace
    AND existing.role_code = source.role_code
    AND existing.action_key = source.action_key
    AND existing.effect = source.effect
);
