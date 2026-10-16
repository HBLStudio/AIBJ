CREATE TABLE reference_table_views (
  category text PRIMARY KEY,
  column_order text[] NOT NULL DEFAULT '{}',
  hidden_columns text[] NOT NULL DEFAULT '{}',
  updated_by uuid NOT NULL REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER reference_table_views_set_updated_at BEFORE UPDATE ON reference_table_views
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
