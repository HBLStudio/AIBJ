-- Public views are seeded from the explicitly retained account, never the first visitor.
-- Snapshot legacy rows before removing other accounts' personal configurations.
CREATE TABLE IF NOT EXISTS data_workspace_view_retirement_backup (
  id uuid PRIMARY KEY,
  snapshot jsonb NOT NULL,
  retired_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS data_workspace_public_views (
  id uuid PRIMARY KEY,
  category text NOT NULL,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 40),
  kind text NOT NULL DEFAULT 'table' CHECK (kind IN ('table', 'kanban')),
  state jsonb NOT NULL DEFAULT '{}'::jsonb,
  sort_order integer NOT NULL DEFAULT 0,
  is_default boolean NOT NULL DEFAULT false,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  updated_by_union_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
DO $$
BEGIN
  -- This identity was matched to the user's screenshot and a unique active local user.
  IF EXISTS (SELECT 1 FROM data_workspace_views)
     AND (SELECT count(*) FROM users WHERE feishu_union_id = 'on_e9362053db85b48d80c567124032c039' AND name = '黄彬琳' AND is_active = true) <> 1 THEN
    RAISE EXCEPTION 'Retained public view identity does not match the verified active user';
  END IF;
END $$;
INSERT INTO data_workspace_view_retirement_backup (id, snapshot)
SELECT id, to_jsonb(v) FROM data_workspace_views v ON CONFLICT (id) DO NOTHING;
INSERT INTO data_workspace_public_views (id, category, name, kind, state, sort_order, is_default, updated_by_union_id, created_at, updated_at)
SELECT id, category, name, kind, state, sort_order,
       row_number() OVER (PARTITION BY category ORDER BY sort_order, created_at, id) = 1,
       owner_union_id, created_at, updated_at
  FROM data_workspace_views WHERE owner_union_id = 'on_e9362053db85b48d80c567124032c039'
ON CONFLICT (id) DO NOTHING;
-- The retained account's original rows remain as a compatibility copy for rollback.
-- Other private rows are retired; old browser caches cannot import them into public views.
DELETE FROM data_workspace_views WHERE owner_union_id <> 'on_e9362053db85b48d80c567124032c039';
CREATE TRIGGER data_workspace_public_views_set_updated_at BEFORE UPDATE ON data_workspace_public_views
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
