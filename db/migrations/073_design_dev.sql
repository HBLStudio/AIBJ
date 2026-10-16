INSERT INTO roles (code, name) VALUES ('design_dev', '设计开发')
ON CONFLICT (code) DO NOTHING;

INSERT INTO permission_policies (workspace, role_code, action_key, effect, is_published)
SELECT source.workspace, source.role_code, source.action_key, source.effect, source.is_published
FROM (VALUES
  ('labor', 'design_dev', 'workspace.access', 'allow', true)
) AS source(workspace, role_code, action_key, effect, is_published)
WHERE NOT EXISTS (
  SELECT 1 FROM permission_policies existing
  WHERE existing.workspace = source.workspace
    AND existing.role_code = source.role_code
    AND existing.action_key = source.action_key
    AND existing.effect = source.effect
);

ALTER TABLE production_orders
  ALTER COLUMN quote_id DROP NOT NULL,
  ALTER COLUMN quote_version DROP NOT NULL;

ALTER TABLE production_order_requests
  ALTER COLUMN quote_id DROP NOT NULL;

CREATE TABLE design_dev_order_requests (
  idempotency_key text PRIMARY KEY,
  owner_union_id text NOT NULL,
  request_fingerprint text NOT NULL,
  order_ids uuid[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
