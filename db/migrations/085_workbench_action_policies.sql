INSERT INTO permission_policies (workspace, role_code, action_key, effect, is_published)
SELECT source.workspace, source.role_code, source.action_key, 'allow', true
FROM (VALUES
  ('quotation', 'sales', 'quote.create'),
  ('quotation', 'sales', 'quote.submit_review'),
  ('quotation', 'sales', 'quote.urgent'),
  ('quotation', 'sales', 'quote.edit'),
  ('quotation', 'sales', 'quote.copy'),
  ('quotation', 'sales', 'quote.delete'),
  ('quotation', 'sales', 'quote.create_production_order'),
  ('quotation', 'quoter', 'quote.approve'),
  ('quotation', 'quoter', 'quote.return'),
  ('quotation', 'quoter', 'quote.transfer'),
  ('quotation', 'quoter', 'quote.edit'),
  ('quotation', 'quoter', 'quote.sync'),
  ('quotation', 'super_admin', 'quote.submit_review'),
  ('quotation', 'super_admin', 'quote.urgent'),
  ('quotation', 'super_admin', 'quote.approve'),
  ('quotation', 'super_admin', 'quote.return'),
  ('quotation', 'super_admin', 'quote.transfer'),
  ('quotation', 'super_admin', 'quote.edit'),
  ('quotation', 'super_admin', 'quote.copy'),
  ('quotation', 'super_admin', 'quote.delete'),
  ('quotation', 'super_admin', 'quote.create_production_order'),
  ('quotation', 'super_admin', 'quote.sync'),
  ('quotation', 'super_admin', 'comment.private.read'),
  ('production', 'sales', 'production.order.create'),
  ('production', 'sales', 'production.order.edit_sales'),
  ('production', 'order_follower', 'production.order.edit_follower'),
  ('production', 'super_admin', 'production.order.create'),
  ('production', 'super_admin', 'production.order.edit_sales'),
  ('production', 'super_admin', 'production.order.edit_follower'),
  ('production', 'sales', 'production.confirm_order'),
  ('production', 'sales', 'production.confirm_cad'),
  ('production', 'sales', 'production.confirm_sample'),
  ('production', 'sales', 'production.void'),
  ('production', 'sales', 'production.mark_shipped'),
  ('production', 'order_follower', 'production.submit_cad'),
  ('production', 'order_follower', 'production.confirm_void'),
  ('production', 'order_follower', 'production.confirm_remake'),
  ('production', 'order_follower', 'production.mark_sample_returned'),
  ('production', 'order_follower', 'production.confirm_supplier'),
  ('production', 'order_follower', 'production.submit_sample_photos'),
  ('production', 'super_admin', 'production.confirm_order'),
  ('production', 'super_admin', 'production.confirm_cad'),
  ('production', 'super_admin', 'production.confirm_sample'),
  ('production', 'super_admin', 'production.confirm_remake'),
  ('production', 'super_admin', 'production.void'),
  ('production', 'super_admin', 'production.confirm_void'),
  ('production', 'super_admin', 'production.mark_shipped'),
  ('production', 'super_admin', 'production.submit_cad'),
  ('production', 'super_admin', 'production.mark_sample_returned'),
  ('production', 'super_admin', 'production.confirm_supplier'),
  ('production', 'super_admin', 'production.submit_sample_photos'),
  ('production', 'super_admin', 'comment.private.read'),
  ('labor', 'super_admin', 'comment.private.read'),
  ('contract', 'super_admin', 'comment.private.read')
) AS source(workspace, role_code, action_key)
WHERE NOT EXISTS (
  SELECT 1 FROM permission_policies existing
   WHERE existing.workspace = source.workspace
     AND existing.role_code = source.role_code
     AND existing.action_key = source.action_key
     AND existing.work_identity IS NULL
     AND existing.record_status IS NULL
     AND existing.field_key IS NULL
     AND existing.effect = 'allow'
);
