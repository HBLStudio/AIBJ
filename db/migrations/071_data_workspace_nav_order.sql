CREATE TABLE IF NOT EXISTS data_workspace_nav_order (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  categories jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by_union_id text NOT NULL,
  CONSTRAINT data_workspace_nav_order_categories_array CHECK (jsonb_typeof(categories) = 'array')
);

DROP TRIGGER IF EXISTS data_workspace_nav_order_set_updated_at ON data_workspace_nav_order;
CREATE TRIGGER data_workspace_nav_order_set_updated_at BEFORE UPDATE ON data_workspace_nav_order
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
