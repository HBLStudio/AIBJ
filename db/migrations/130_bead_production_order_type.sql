ALTER TABLE production_orders
  DROP CONSTRAINT IF EXISTS production_orders_order_type_check,
  DROP CONSTRAINT IF EXISTS production_orders_workflow_status_check;

ALTER TABLE production_orders
  ADD CONSTRAINT production_orders_order_type_check
    CHECK (order_type IS NULL OR order_type IN ('样品', '大货', '串珠款')),
  ADD CONSTRAINT production_orders_workflow_status_check
    CHECK (workflow_status IN (
      '待指派跟单员',
      '待提交CAD',
      '待确认CAD',
      '待确认供应商',
      '待跟单填写SKU',
      '工费确认中',
      '待合同下单',
      '待提交模具影像',
      '待确认模具影像',
      '待寄回样品',
      '待提交样品图',
      '待确认样品',
      '待重新做判断',
      '待确认作废',
      '已完成',
      '已作废'
    ));
