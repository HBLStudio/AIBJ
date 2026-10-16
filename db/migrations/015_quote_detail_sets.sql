CREATE TABLE quote_detail_sets (
  quote_id uuid PRIMARY KEY REFERENCES quotes(id) ON DELETE CASCADE,
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  rows jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER quote_detail_sets_set_updated_at BEFORE UPDATE ON quote_detail_sets
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
