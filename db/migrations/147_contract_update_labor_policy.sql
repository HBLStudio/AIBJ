-- Move update_labor initiation from quoter/design_dev in labor workspace
-- to purchaser (and super_admin) in the contract workspace.
INSERT INTO permission_policies (workspace, role_code, action_key, effect, is_published)
SELECT source.workspace, source.role_code, source.action_key, source.effect, true
FROM (VALUES
  ('contract', 'purchaser', 'contract.update_labor', 'allow'),
  ('contract', 'super_admin', 'contract.update_labor', 'allow'),
  ('labor', 'quoter', 'labor.update_labor', 'deny'),
  ('labor', 'design_dev', 'labor.update_labor', 'deny'),
  ('labor', 'super_admin', 'labor.update_labor', 'deny')
) AS source(workspace, role_code, action_key, effect)
WHERE NOT EXISTS (
  SELECT 1 FROM permission_policies existing
   WHERE existing.workspace = source.workspace
     AND existing.role_code = source.role_code
     AND existing.action_key = source.action_key
     AND existing.work_identity IS NULL
     AND existing.record_status IS NULL
     AND existing.field_key IS NULL
     AND existing.effect = source.effect
);
