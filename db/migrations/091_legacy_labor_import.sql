ALTER TABLE labor_fee_confirmations
  ADD COLUMN IF NOT EXISTS legacy_labor_id text;
