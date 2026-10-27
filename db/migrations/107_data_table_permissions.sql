-- Names are resolved once to stable union IDs. Ambiguous names receive no management grant.
CREATE TABLE data_permission_managers (
  union_id text PRIMARY KEY REFERENCES users(feishu_union_id),
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO data_permission_managers (union_id)
SELECT min(feishu_union_id) FROM users
WHERE is_active = true AND name IN ('黄彬琳', '王沈翔') AND feishu_union_id IS NOT NULL
GROUP BY name HAVING count(*) = 1;

CREATE TABLE data_table_grants (
  category text NOT NULL,
  union_id text NOT NULL REFERENCES users(feishu_union_id),
  permission text NOT NULL CHECK (permission IN ('read', 'edit')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by_union_id text REFERENCES users(feishu_union_id),
  PRIMARY KEY (union_id, category, permission)
);

CREATE TABLE data_table_permission_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category text NOT NULL,
  union_id text NOT NULL REFERENCES users(feishu_union_id),
  permission text NOT NULL CHECK (permission IN ('read', 'edit')),
  enabled boolean NOT NULL,
  actor_union_id text NOT NULL REFERENCES users(feishu_union_id),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Snapshot existing access once. Later role assignments do not grant table access.
WITH categories(category) AS (VALUES
  ('石头表'), ('石头材质形状表'), ('上架款K金素链'), ('供应商花名册'), ('汇率维护'),
  ('链条表'), ('配件表'), ('链条电镀费表'), ('倒模电镀费表'), ('焊接费表'), ('利润表'),
  ('其他费表'), ('石位链工费表'), ('镶工费表'), ('版费表'), ('执抛费表'), ('胚底费表'), ('珍珠费表')
), existing_users AS (
  SELECT DISTINCT u.feishu_union_id AS union_id FROM users u
  JOIN role_assignments ra ON ra.user_id = u.id AND ra.is_active = true
  JOIN roles r ON r.id = ra.role_id AND r.code IN ('super_admin', 'quoter')
  JOIN permission_policies p ON p.role_code = r.code AND p.workspace = 'data'
    AND p.action_key = 'workspace.access' AND p.effect = 'allow' AND p.is_published = true
  WHERE u.is_active = true AND u.feishu_union_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM permission_policies d WHERE d.workspace = p.workspace
      AND d.role_code = p.role_code AND d.action_key = p.action_key
      AND d.field_key IS NOT DISTINCT FROM p.field_key
      AND d.work_identity IS NOT DISTINCT FROM p.work_identity
      AND d.record_status IS NOT DISTINCT FROM p.record_status
      AND d.effect = 'deny' AND d.is_published = true)
)
INSERT INTO data_table_grants (category, union_id, permission)
SELECT c.category, u.union_id, 'read' FROM categories c CROSS JOIN existing_users u;

INSERT INTO data_table_grants (category, union_id, permission)
SELECT g.category, g.union_id, 'edit' FROM data_table_grants g
WHERE g.permission = 'read' AND g.category <> '汇率维护'
AND NOT EXISTS (SELECT 1 FROM data_permission_managers m WHERE m.union_id = g.union_id);

-- Preserve the old exchange-rate editors, except the two permission managers.
INSERT INTO data_table_grants (category, union_id, permission)
SELECT DISTINCT '汇率维护', u.feishu_union_id, 'edit' FROM users u
WHERE u.is_active = true AND u.feishu_union_id IS NOT NULL
AND NOT EXISTS (SELECT 1 FROM data_permission_managers m WHERE m.union_id = u.feishu_union_id)
AND (EXISTS (SELECT 1 FROM currency_exchange_rate_managers m WHERE m.union_id = u.feishu_union_id)
  OR EXISTS (SELECT 1 FROM role_assignments ra JOIN roles r ON r.id = ra.role_id
    WHERE ra.user_id = u.id AND ra.is_active = true AND r.code = 'super_admin'));
