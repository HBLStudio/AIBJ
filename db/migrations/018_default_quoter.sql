ALTER TABLE users ADD COLUMN IF NOT EXISTS default_quoter_union_id text;

CREATE INDEX IF NOT EXISTS users_default_quoter_union_idx ON users (default_quoter_union_id)
WHERE default_quoter_union_id IS NOT NULL;
