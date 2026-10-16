INSERT INTO permission_policies (workspace, role_code, action_key, effect, is_published)
SELECT source.workspace, source.role_code, source.action_key, 'allow', true
FROM (VALUES
  ('overview', 'super_admin', 'workspace.access'),
  ('overview', 'boss', 'workspace.access')
) AS source(workspace, role_code, action_key)
WHERE NOT EXISTS (
  SELECT 1 FROM permission_policies existing
   WHERE existing.workspace = source.workspace
     AND existing.role_code = source.role_code
     AND existing.action_key = source.action_key
     AND existing.effect = 'allow'
);
