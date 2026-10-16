ALTER TABLE production_orders
  ADD COLUMN IF NOT EXISTS workflow_status text NOT NULL DEFAULT '待提交CAD';

UPDATE production_orders po
   SET workflow_status = CASE
     WHEN COALESCE(po.void_status, '') = '作废' OR COALESCE(po.remake_result, '') = '确认退货' THEN '已作废'
     WHEN po.order_type = '大货' AND EXISTS (
       SELECT 1 FROM production_quotes pq
        WHERE pq.production_record_id = po.feishu_record_id AND pq.deleted_at IS NULL
          AND pq.contract_status IN ('已下发', '已变更')
     ) THEN '已完成'
     WHEN po.order_type = '样品' AND (COALESCE(po.shipped, '') = '已发货' OR COALESCE(po.sample_result, '') = '入库发货') THEN '已完成'
     WHEN po.create_method IN ('excel', 'price_increase') THEN '工费确认中'
     WHEN COALESCE(po.cad_result, '') = '重画' THEN '待提交CAD'
     WHEN COALESCE(po.cad_result, '') = '' THEN
       CASE
         WHEN NULLIF(BTRIM(po.payload->>'cadSubmittedAt'), '') IS NOT NULL THEN '待确认CAD'
         WHEN jsonb_typeof(po.payload->'cadImages') = 'array' AND jsonb_array_length(po.payload->'cadImages') > 0 THEN '待确认CAD'
         WHEN jsonb_typeof(po.payload->'fields'->'CAD图') = 'array' AND jsonb_array_length(po.payload->'fields'->'CAD图') > 0 THEN '待确认CAD'
         ELSE '待提交CAD'
       END
     WHEN COALESCE(po.cad_result, '') = '可生产' AND COALESCE(po.sample_result, '') = '重新做' THEN '待重新做判断'
     WHEN po.order_type = '样品'
      AND COALESCE(po.cad_result, '') = '可生产'
      AND COALESCE(po.sample_result, '') = ''
      AND EXISTS (
        SELECT 1 FROM production_quotes pq
         WHERE pq.production_record_id = po.feishu_record_id AND pq.deleted_at IS NULL
           AND pq.contract_status IN ('已下发', '已变更')
      ) THEN
       CASE
         WHEN po.sample_returned_at IS NOT NULL
          AND (
            (jsonb_typeof(po.payload->'sampleImages') = 'array' AND jsonb_array_length(po.payload->'sampleImages') > 0)
            OR (jsonb_typeof(po.payload->'fields'->'样品实物图') = 'array' AND jsonb_array_length(po.payload->'fields'->'样品实物图') > 0)
          ) THEN '待确认样品'
         WHEN po.sample_returned_at IS NOT NULL THEN '待提交样品图'
         ELSE '待寄回样品'
       END
     WHEN COALESCE(po.cad_result, '') = '可生产'
      AND NULLIF(BTRIM(po.payload->>'supplier'), '') IS NULL
      AND NULLIF(BTRIM(po.payload->>'quoterUnionId'), '') IS NULL
       THEN '待确认供应商'
     ELSE '工费确认中'
   END;

ALTER TABLE production_orders
  ADD CONSTRAINT production_orders_workflow_status_check
    CHECK (workflow_status IN (
      '待提交CAD',
      '待确认CAD',
      '待确认供应商',
      '工费确认中',
      '待合同下单',
      '待寄回样品',
      '待提交样品图',
      '待确认样品',
      '待重新做判断',
      '待确认作废',
      '已完成',
      '已作废'
    ));
