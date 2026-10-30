INSERT INTO permission_policies (workspace, role_code, action_key, effect, is_published)
SELECT source.workspace, source.role_code, source.action_key, 'allow', true
FROM (VALUES
  ('production', 'sales', 'production.return_to_step'),
  ('production', 'design_dev', 'production.return_to_step'),
  ('production', 'quoter', 'production.return_to_step'),
  ('production', 'order_follower', 'production.return_to_step'),
  ('production', 'super_admin', 'production.return_to_step')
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
