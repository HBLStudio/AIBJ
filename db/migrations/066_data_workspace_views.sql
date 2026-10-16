CREATE TABLE IF NOT EXISTS data_workspace_views (
  id uuid PRIMARY KEY,
  owner_union_id text NOT NULL,
  category text NOT NULL,
  name text NOT NULL,
  kind text NOT NULL DEFAULT 'table',
  state jsonb NOT NULL DEFAULT '{}'::jsonb,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT data_workspace_views_kind_check CHECK (kind IN ('table', 'kanban')),
  CONSTRAINT data_workspace_views_name_check CHECK (char_length(btrim(name)) BETWEEN 1 AND 40)
);

DROP TRIGGER IF EXISTS data_workspace_views_set_updated_at ON data_workspace_views;
CREATE TRIGGER data_workspace_views_set_updated_at BEFORE UPDATE ON data_workspace_views
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
