ALTER TABLE quote_comments
  ADD COLUMN IF NOT EXISTS withdrawn_at timestamptz,
  ADD COLUMN IF NOT EXISTS edited_at timestamptz;

ALTER TABLE labor_comments
  ADD COLUMN IF NOT EXISTS withdrawn_at timestamptz,
  ADD COLUMN IF NOT EXISTS edited_at timestamptz;
