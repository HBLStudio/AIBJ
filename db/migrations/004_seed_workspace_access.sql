INSERT INTO permission_policies (workspace, role_code, action_key, effect, is_published) VALUES
  ('quotation', 'super_admin', 'workspace.access', 'allow', true),
  ('quotation', 'sales', 'workspace.access', 'allow', true),
  ('quotation', 'quoter', 'workspace.access', 'allow', true),
  ('labor', 'super_admin', 'workspace.access', 'allow', true),
  ('labor', 'quoter', 'workspace.access', 'allow', true),
  ('labor', 'boss', 'workspace.access', 'allow', true),
  ('contract', 'super_admin', 'workspace.access', 'allow', true),
  ('contract', 'purchaser', 'workspace.access', 'allow', true),
  ('operations', 'super_admin', 'workspace.access', 'allow', true);
