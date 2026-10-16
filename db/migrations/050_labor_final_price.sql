ALTER TABLE labor_fee_confirmations
  ADD COLUMN IF NOT EXISTS final_price numeric(18, 2),
  ADD COLUMN IF NOT EXISTS final_plate_fee numeric(18, 2);

ALTER TABLE labor_fee_confirmations
  DROP CONSTRAINT IF EXISTS labor_fee_confirmations_final_price_nonnegative,
  DROP CONSTRAINT IF EXISTS labor_fee_confirmations_final_plate_fee_nonnegative;

ALTER TABLE labor_fee_confirmations
  ADD CONSTRAINT labor_fee_confirmations_final_price_nonnegative CHECK (final_price IS NULL OR final_price >= 0),
  ADD CONSTRAINT labor_fee_confirmations_final_plate_fee_nonnegative CHECK (final_plate_fee IS NULL OR final_plate_fee >= 0);
