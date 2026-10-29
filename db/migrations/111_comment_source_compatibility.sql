-- Recipient-specific notification comments keep the indexes introduced in 110.
-- Ordinary source comments still need one row per record/source, including retries.
CREATE UNIQUE INDEX IF NOT EXISTS quote_comments_record_source_general_idx
  ON quote_comments (quote_id, source_key)
  WHERE source_key IS NOT NULL AND visible_to_union_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS labor_comments_record_source_general_idx
  ON labor_comments (labor_fee_confirmation_id, source_key)
  WHERE source_key IS NOT NULL AND visible_to_union_id IS NULL;
