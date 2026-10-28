-- Read-only access to every local production workspace record.
INSERT INTO roles (code, name)
VALUES ('production_reader', '生产数据只读')
ON CONFLICT (code) DO NOTHING;

INSERT INTO permission_policies (workspace, role_code, action_key, effect, is_published)
SELECT 'production', 'production_reader', 'workspace.access', 'allow', true
WHERE NOT EXISTS (
  SELECT 1 FROM permission_policies
   WHERE workspace = 'production'
     AND role_code = 'production_reader'
     AND action_key = 'workspace.access'
     AND effect = 'allow'
);

-- Assign the initial named user only when the local union_id identity is unique.
INSERT INTO role_assignments (user_id, role_id, is_active)
SELECT u.id, r.id, true
  FROM users u
  JOIN roles r ON r.code = 'production_reader'
 WHERE u.name = '曾小芳'
   AND u.is_active = true
   AND u.feishu_union_id IS NOT NULL
   AND (SELECT count(*) FROM users same_name WHERE same_name.name = '曾小芳' AND same_name.is_active = true) = 1
   AND NOT EXISTS (
     SELECT 1 FROM role_assignments existing
      WHERE existing.user_id = u.id AND existing.role_id = r.id AND existing.work_identity IS NULL
   );
