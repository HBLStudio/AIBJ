ALTER TABLE reference_records
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS created_by_union_id text,
  ADD COLUMN IF NOT EXISTS updated_by_union_id text;

UPDATE reference_records
   SET created_at = COALESCE(updated_at, synced_at, created_at);

DROP TRIGGER IF EXISTS reference_records_set_updated_at ON reference_records;
