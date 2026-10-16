INSERT INTO roles (code, name) VALUES ('labor_fee_reader', '确认工费只读')
ON CONFLICT (code) DO NOTHING;

INSERT INTO permission_policies (workspace, role_code, action_key, effect, is_published)
SELECT source.workspace, source.role_code, source.action_key, source.effect, source.is_published
FROM (VALUES
  ('labor', 'labor_fee_reader', 'workspace.access', 'allow', true)
) AS source(workspace, role_code, action_key, effect, is_published)
WHERE NOT EXISTS (
  SELECT 1 FROM permission_policies existing
  WHERE existing.workspace = source.workspace
    AND existing.role_code = source.role_code
    AND existing.action_key = source.action_key
    AND existing.effect = source.effect
);

CREATE TABLE alert_aggregates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_type text NOT NULL,
  feishu_table text NOT NULL,
  error_code text NOT NULL,
  window_started_at timestamptz NOT NULL,
  window_ends_at timestamptz NOT NULL,
  occurrence_count integer NOT NULL DEFAULT 1,
  first_message text,
  last_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX alert_aggregates_window_idx
  ON alert_aggregates (operation_type, feishu_table, error_code, window_ends_at);

CREATE TRIGGER alert_aggregates_set_updated_at BEFORE UPDATE ON alert_aggregates
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
