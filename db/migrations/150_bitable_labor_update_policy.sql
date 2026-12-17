INSERT INTO permission_policies (workspace, role_code, action_key, effect, is_published)
SELECT 'labor', 'quoter', 'labor.update_bitable_labor', 'allow', true
WHERE NOT EXISTS (
  SELECT 1 FROM permission_policies
   WHERE workspace = 'labor' AND role_code = 'quoter'
     AND action_key = 'labor.update_bitable_labor' AND effect = 'allow'
     AND field_key IS NULL AND work_identity IS NULL AND record_status IS NULL
);
