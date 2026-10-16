INSERT INTO production_quotes (
  source_base_token, source_table_id, feishu_record_id, production_record_id, production_order_id,
  status, labor_type, labor_status, contract_status, primary_quoter_union_id,
  effective_quoter_union_id, purchaser_union_id, supplier_name, payload, sync_status
)
SELECT
  'local', 'production_orders', NULL, NULL, po.id,
  '报价处理', '原始工费', '报价处理', '未下发',
  NULLIF(BTRIM(po.payload->>'quoterUnionId'), ''),
  NULLIF(BTRIM(po.payload->>'quoterUnionId'), ''),
  NULLIF(BTRIM(po.payload->>'purchaserUnionId'), ''),
  NULLIF(BTRIM(po.payload->>'supplier'), ''),
  jsonb_build_object(
    'source', jsonb_build_object('origin', 'local_production_order', 'production_order_id', po.id::text),
    'fields', jsonb_build_object(
      'SKU', COALESCE(po.sku, po.payload->>'sku', ''),
      '生产要求', COALESCE(po.payload->>'productionRequirements', ''),
      '供应商', COALESCE(po.payload->>'supplier', ''),
      '修改供应商', COALESCE(po.payload->>'supplier', ''),
      '数量', COALESCE(po.payload->'orderQuantity', '""'::jsonb),
      '下单数量', COALESCE(po.payload->'orderQuantity', '""'::jsonb),
      '订单类型', COALESCE(po.payload->'orderType', CASE WHEN po.order_type IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(po.order_type) END),
      '产品图', COALESCE(po.payload->'productImages', '[]'::jsonb),
      'CAD图', COALESCE(po.payload->'cadImages', '[]'::jsonb),
      '跟单员', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('id', u.feishu_union_id, 'id_type', 'union_id', 'name', u.name))
          FROM users u WHERE u.feishu_union_id = po.handler_union_id
      ), '[]'::jsonb),
      '业务员', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('id', u.feishu_union_id, 'id_type', 'union_id', 'name', u.name))
          FROM users u WHERE u.feishu_union_id = po.salesperson_union_id
      ), '[]'::jsonb),
      '报价员', jsonb_build_array(jsonb_build_object(
        'id', NULLIF(BTRIM(po.payload->>'quoterUnionId'), ''),
        'id_type', 'union_id',
        'name', COALESCE(quoter.name, NULLIF(BTRIM(po.payload->>'quoterUnionId'), ''))
      )),
      '采购员', CASE WHEN NULLIF(BTRIM(po.payload->>'purchaserUnionId'), '') IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(jsonb_build_object(
        'id', NULLIF(BTRIM(po.payload->>'purchaserUnionId'), ''),
        'id_type', 'union_id',
        'name', COALESCE(purchaser.name, NULLIF(BTRIM(po.payload->>'purchaserUnionId'), ''))
      )) END,
      '确认工费状态', '报价处理',
      '合同状态', '未下发'
    )
  ),
  'synced'
FROM production_orders po
LEFT JOIN users quoter ON quoter.feishu_union_id = NULLIF(BTRIM(po.payload->>'quoterUnionId'), '')
LEFT JOIN users purchaser ON purchaser.feishu_union_id = NULLIF(BTRIM(po.payload->>'purchaserUnionId'), '')
WHERE po.deleted_at IS NULL
  AND po.workflow_status = '工费确认中'
  AND po.create_method <> 'excel'
  AND po.feishu_record_id IS NULL
  AND po.payload->>'origin' = 'test'
  AND NULLIF(BTRIM(po.payload->>'quoterUnionId'), '') IS NOT NULL
  AND NULLIF(BTRIM(po.payload->>'supplier'), '') IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM production_quotes existing
     WHERE existing.production_order_id = po.id AND existing.deleted_at IS NULL
  );

INSERT INTO labor_fee_confirmations (production_quote_id, status, owner_id, snapshot, sync_status)
SELECT pq.id, pq.labor_status, u.id, jsonb_build_object('fields', pq.payload->'fields'), 'synced'
FROM production_quotes pq
LEFT JOIN users u ON u.feishu_union_id = pq.effective_quoter_union_id AND u.is_active = true
WHERE pq.production_order_id IS NOT NULL
  AND pq.source_base_token = 'local'
  AND pq.source_table_id = 'production_orders'
  AND pq.feishu_record_id IS NULL
  AND pq.deleted_at IS NULL
  AND pq.labor_status IS DISTINCT FROM '审核通过'
  AND NOT EXISTS (
    SELECT 1 FROM labor_fee_confirmations l
     WHERE l.production_quote_id = pq.id AND l.deleted_at IS NULL
  );

INSERT INTO supplier_contracts (production_quote_id, status, supplier_name, owner_id, payload, sync_status)
SELECT pq.id, '未下发', pq.supplier_name, u.id, pq.payload, 'synced'
FROM production_quotes pq
LEFT JOIN users u ON u.feishu_union_id = pq.purchaser_union_id AND u.is_active = true
WHERE pq.production_order_id IS NOT NULL
  AND pq.source_base_token = 'local'
  AND pq.source_table_id = 'production_orders'
  AND pq.feishu_record_id IS NULL
  AND pq.deleted_at IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM supplier_contracts c
     WHERE c.production_quote_id = pq.id AND c.deleted_at IS NULL
  );
