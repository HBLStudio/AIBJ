CREATE TABLE IF NOT EXISTS contract_purchase_batch_counters (
  batch_date date PRIMARY KEY,
  sequence_no integer NOT NULL CHECK (sequence_no > 0)
);

ALTER TABLE contract_export_records
  ADD COLUMN IF NOT EXISTS purchase_batch_no text
  CHECK (purchase_batch_no IS NULL OR purchase_batch_no ~ '^[0-9]{8,}$');
