CREATE TABLE IF NOT EXISTS production_public_column_preferences (
  owner_union_id text PRIMARY KEY REFERENCES users(feishu_union_id) ON DELETE CASCADE,
  columns jsonb NOT NULL CHECK (jsonb_typeof(columns) = 'object'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
