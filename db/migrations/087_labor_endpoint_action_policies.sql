INSERT INTO permission_policies (workspace, role_code, action_key, effect, is_published)
SELECT source.workspace, source.role_code, source.action_key, 'allow', true
FROM (VALUES
  ('labor', 'super_admin', 'labor.design_dev_order.create'),
  ('labor', 'design_dev', 'labor.design_dev_order.create'),
  ('labor', 'quoter', 'labor.design_dev_order.create'),
  ('labor', 'super_admin', 'labor.related_quote.link'),
  ('labor', 'quoter', 'labor.related_quote.link'),
  ('labor', 'design_dev', 'labor.related_quote.link'),
  ('labor', 'labor_fee_reader', 'labor.reader_export')
) AS source(workspace, role_code, action_key)
WHERE NOT EXISTS (
  SELECT 1 FROM permission_policies existing
   WHERE existing.workspace = source.workspace AND existing.role_code = source.role_code
     AND existing.action_key = source.action_key AND existing.effect = 'allow'
);
