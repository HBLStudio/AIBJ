INSERT INTO permission_policies (workspace, role_code, action_key, effect, is_published)
SELECT 'labor', source.role_code, 'labor.detail_export', 'allow', true
FROM (VALUES ('quoter')) AS source(role_code)
WHERE NOT EXISTS (
  SELECT 1 FROM permission_policies existing
   WHERE existing.workspace = 'labor'
     AND existing.role_code = source.role_code
     AND existing.action_key = 'labor.detail_export'
     AND existing.effect = 'allow'
);
