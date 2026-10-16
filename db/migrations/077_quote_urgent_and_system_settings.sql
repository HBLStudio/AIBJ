ALTER TABLE quotes
  ADD COLUMN IF NOT EXISTS urgent_at timestamptz;

CREATE INDEX IF NOT EXISTS quotes_quote_review_urgent_idx
  ON quotes (urgent_at DESC NULLS LAST, review_submitted_at DESC NULLS LAST, created_at DESC, id DESC)
  WHERE deleted_at IS NULL AND urgent_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS quote_urgent_daily_usage (
  actor_union_id text NOT NULL,
  used_on date NOT NULL,
  used_count integer NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (actor_union_id, used_on)
);

CREATE TABLE IF NOT EXISTS system_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NULL REFERENCES users(id)
);

INSERT INTO system_settings (key, value)
VALUES ('sales_quote_urgent_daily_limit', '2'::jsonb)
ON CONFLICT (key) DO NOTHING;
