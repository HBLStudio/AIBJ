INSERT INTO permission_policies (workspace, role_code, action_key, effect, is_published)
SELECT 'labor', 'super_admin', 'labor.reader_export', 'allow', true
WHERE NOT EXISTS (
  SELECT 1 FROM permission_policies
   WHERE workspace = 'labor' AND role_code = 'super_admin'
     AND action_key = 'labor.reader_export' AND effect = 'allow'
);
