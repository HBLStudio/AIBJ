CREATE TABLE IF NOT EXISTS production_custom_export_preferences (
  owner_union_id text PRIMARY KEY REFERENCES users(feishu_union_id) ON DELETE CASCADE,
  fields jsonb NOT NULL CHECK (jsonb_typeof(fields) = 'array'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
