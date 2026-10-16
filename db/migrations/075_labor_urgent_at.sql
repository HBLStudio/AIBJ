ALTER TABLE labor_fee_confirmations
  ADD COLUMN IF NOT EXISTS urgent_at timestamptz;

CREATE INDEX IF NOT EXISTS labor_fee_confirmations_boss_review_urgent_idx
  ON labor_fee_confirmations (urgent_at DESC NULLS LAST, updated_at DESC, id DESC)
  WHERE deleted_at IS NULL AND urgent_at IS NOT NULL;
