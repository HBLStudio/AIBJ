-- Followers can enter the contract workspace for their own production orders
-- and return a contract for modification. Archive/download/issue permissions
-- stay with purchasers and administrators.
INSERT INTO permission_policies (workspace, role_code, action_key, effect, is_published)
SELECT source.workspace, source.role_code, source.action_key, 'allow', true
FROM (VALUES
  ('contract', 'order_follower', 'workspace.access'),
  ('contract', 'order_follower', 'contract.return_modification'),
  ('contract', 'super_admin', 'contract.return_modification')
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
