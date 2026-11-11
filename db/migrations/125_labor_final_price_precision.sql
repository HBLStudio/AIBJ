-- Widen the fractional precision without reducing the existing integer range.
-- Run in the exclusive maintenance window; existing amounts remain unchanged.
ALTER TABLE labor_fee_confirmations
  ALTER COLUMN final_price TYPE numeric(19, 3);
