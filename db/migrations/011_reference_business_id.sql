ALTER TABLE reference_records
  ADD COLUMN IF NOT EXISTS business_id text;

CREATE UNIQUE INDEX IF NOT EXISTS reference_records_category_business_id_idx
  ON reference_records (category, business_id)
  WHERE business_id IS NOT NULL AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS reference_records_lookup_idx
  ON reference_records (category, business_id)
  WHERE deleted_at IS NULL;
