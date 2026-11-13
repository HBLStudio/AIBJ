-- Personnel scope roles never grant a workspace until a saved range is present.
INSERT INTO roles (code, name) VALUES
  ('workspace_reader', '仅阅读'), ('workspace_editor', '可编辑')
ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name;

CREATE TABLE personnel_workspace_scopes (
  user_id uuid NOT NULL REFERENCES users(id),
  role_code text NOT NULL CHECK (role_code IN ('workspace_reader', 'workspace_editor')),
  workspace text NOT NULL CHECK (workspace IN ('quotation', 'production', 'labor', 'contract')),
  PRIMARY KEY (user_id, role_code, workspace)
);

-- Retain active ranges. Departed people's saved configuration remains inactive.
INSERT INTO personnel_workspace_scopes (user_id, role_code, workspace)
SELECT DISTINCT ra.user_id, 'workspace_reader',
       CASE r.code WHEN 'labor_fee_reader' THEN 'labor' ELSE 'production' END
  FROM role_assignments ra JOIN roles r ON r.id = ra.role_id
  JOIN users legacy_user ON legacy_user.id = ra.user_id
 WHERE r.code IN ('labor_fee_reader', 'production_reader')
   AND (ra.is_active = true OR legacy_user.is_active = false)
ON CONFLICT DO NOTHING;

UPDATE role_assignments scoped_assignment
   SET is_active = legacy_user.is_active
  FROM roles current_definition, users legacy_user
 WHERE scoped_assignment.role_id = current_definition.id AND current_definition.code = 'workspace_reader'
   AND legacy_user.id = scoped_assignment.user_id
   AND (legacy_user.is_active = false OR EXISTS (
     SELECT 1 FROM role_assignments legacy JOIN roles r ON r.id = legacy.role_id
      WHERE legacy.user_id = scoped_assignment.user_id AND legacy.is_active = true
        AND r.code IN ('labor_fee_reader', 'production_reader')
   ));

INSERT INTO role_assignments (user_id, role_id, is_active)
SELECT legacy.user_id, reader.id, bool_or(legacy.is_active AND legacy_user.is_active)
  FROM role_assignments legacy
  JOIN roles previous ON previous.id = legacy.role_id AND previous.code IN ('labor_fee_reader', 'production_reader')
  JOIN users legacy_user ON legacy_user.id = legacy.user_id
  CROSS JOIN roles reader
 WHERE reader.code = 'workspace_reader'
   AND NOT EXISTS (SELECT 1 FROM role_assignments existing_assignment WHERE existing_assignment.user_id = legacy.user_id AND existing_assignment.role_id = reader.id)
 GROUP BY legacy.user_id, reader.id;

-- Archive the complete removed assignments in the ordinary audit history.
INSERT INTO audit_logs (action, entity_type, entity_id, before_value, after_value, source)
SELECT 'admin.user.workspace_scopes.migrate', 'user', ra.user_id,
       jsonb_build_object('assignments', jsonb_agg(to_jsonb(ra) || jsonb_build_object('role_code', r.code, 'role_name', r.name))),
       jsonb_build_object('role', '仅阅读', 'workspaces',
         (SELECT jsonb_agg(g.workspace ORDER BY g.workspace) FROM personnel_workspace_scopes g
           WHERE g.user_id = ra.user_id AND g.role_code = 'workspace_reader')),
       'migration'
  FROM role_assignments ra JOIN roles r ON r.id = ra.role_id
 WHERE r.code IN ('labor_fee_reader', 'production_reader')
 GROUP BY ra.user_id;

DELETE FROM role_assignments ra USING roles r
 WHERE ra.role_id = r.id AND r.code IN ('labor_fee_reader', 'production_reader');

UPDATE auth_sessions SET acting_as_role = 'workspace_reader'
 WHERE acting_as_role IN ('labor_fee_reader', 'production_reader');

INSERT INTO permission_policies (workspace, role_code, action_key, effect, is_published)
SELECT workspace.code, role.code, 'workspace.access', 'allow', true
  FROM (VALUES ('quotation'), ('production'), ('labor'), ('contract')) workspace(code)
 CROSS JOIN (VALUES ('workspace_reader'), ('workspace_editor')) role(code)
 WHERE NOT EXISTS (
   SELECT 1 FROM permission_policies p WHERE p.workspace = workspace.code
     AND p.role_code = role.code AND p.action_key = 'workspace.access' AND p.effect = 'allow'
 );

-- Data maintenance only. Workflow policies are deliberately not inherited.
INSERT INTO permission_policies (workspace, role_code, action_key, effect, is_published)
SELECT source.workspace, source.role_code, source.action_key, 'allow', true
FROM (VALUES
  ('quotation', 'workspace_editor', 'quote.edit'),
  ('production', 'workspace_editor', 'production.order.edit_sales'),
  ('production', 'workspace_editor', 'production.order.edit_follower'),
  ('labor', 'workspace_editor', 'labor.save'),
  ('labor', 'workspace_reader', 'labor.reader_export'),
  ('labor', 'workspace_editor', 'labor.reader_export'),
  ('contract', 'workspace_editor', 'contract.save')
) source(workspace, role_code, action_key)
WHERE NOT EXISTS (
  SELECT 1 FROM permission_policies p WHERE p.workspace = source.workspace
    AND p.role_code = source.role_code AND p.action_key = source.action_key AND p.effect = 'allow'
);
