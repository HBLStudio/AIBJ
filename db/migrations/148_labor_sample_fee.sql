ALTER TABLE labor_fee_confirmations
  ADD COLUMN IF NOT EXISTS sample_fee numeric(18, 2);

ALTER TABLE labor_fee_confirmations
  DROP CONSTRAINT IF EXISTS labor_fee_confirmations_sample_fee_nonnegative;

ALTER TABLE labor_fee_confirmations
  ADD CONSTRAINT labor_fee_confirmations_sample_fee_nonnegative CHECK (sample_fee IS NULL OR sample_fee >= 0);
