-- Pending 涨价工费 rows keep feishu_record_id NULL until Worker creates the Feishu record.
-- UNIQUE (source_base_token, source_table_id, feishu_record_id) still allows multiple NULLs.
ALTER TABLE production_quotes
  ALTER COLUMN feishu_record_id DROP NOT NULL;

ALTER TABLE production_quotes
  ADD COLUMN IF NOT EXISTS source_production_quote_id uuid REFERENCES production_quotes(id);

CREATE INDEX IF NOT EXISTS production_quotes_source_quote_idx
  ON production_quotes (source_production_quote_id)
  WHERE source_production_quote_id IS NOT NULL AND deleted_at IS NULL;
