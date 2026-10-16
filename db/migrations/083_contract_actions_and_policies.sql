INSERT INTO permission_policies (workspace, role_code, action_key, effect, is_published)
SELECT source.workspace, source.role_code, source.action_key, 'allow', true
FROM (VALUES
  ('contract', 'super_admin', 'contract.export'),
  ('contract', 'purchaser', 'contract.export'),
  ('contract', 'super_admin', 'contract.withdraw'),
  ('contract', 'purchaser', 'contract.withdraw'),
  ('labor', 'super_admin', 'labor.save'),
  ('labor', 'quoter', 'labor.save'),
  ('labor', 'design_dev', 'labor.save'),
  ('labor', 'boss', 'labor.save'),
  ('labor', 'super_admin', 'labor.submit_review'),
  ('labor', 'quoter', 'labor.submit_review'),
  ('labor', 'design_dev', 'labor.submit_review'),
  ('labor', 'super_admin', 'labor.withdraw_review'),
  ('labor', 'quoter', 'labor.withdraw_review'),
  ('labor', 'design_dev', 'labor.withdraw_review'),
  ('labor', 'super_admin', 'labor.withdraw_approval'),
  ('labor', 'boss', 'labor.withdraw_approval'),
  ('labor', 'super_admin', 'labor.approve'),
  ('labor', 'boss', 'labor.approve'),
  ('labor', 'super_admin', 'labor.return'),
  ('labor', 'boss', 'labor.return'),
  ('labor', 'super_admin', 'labor.return_to_follower'),
  ('labor', 'quoter', 'labor.return_to_follower'),
  ('labor', 'design_dev', 'labor.return_to_follower'),
  ('labor', 'super_admin', 'labor.urgent'),
  ('labor', 'quoter', 'labor.urgent'),
  ('labor', 'design_dev', 'labor.urgent'),
  ('labor', 'super_admin', 'labor.update_labor'),
  ('labor', 'quoter', 'labor.update_labor'),
  ('labor', 'design_dev', 'labor.update_labor'),
  ('labor', 'super_admin', 'labor.increase_labor'),
  ('labor', 'quoter', 'labor.increase_labor'),
  ('labor', 'design_dev', 'labor.increase_labor')
) AS source(workspace, role_code, action_key)
WHERE NOT EXISTS (
  SELECT 1 FROM permission_policies existing
   WHERE existing.workspace = source.workspace AND existing.role_code = source.role_code
     AND existing.action_key = source.action_key AND existing.effect = 'allow'
);
