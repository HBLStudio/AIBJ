ALTER TABLE quotes
  ADD COLUMN IF NOT EXISTS upload_batch_id uuid,
  ADD COLUMN IF NOT EXISTS upload_seq integer;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'quotes_upload_queue_chk'
  ) THEN
    ALTER TABLE quotes
      ADD CONSTRAINT quotes_upload_queue_chk
      CHECK (
        (upload_batch_id IS NULL AND upload_seq IS NULL)
        OR (upload_batch_id IS NOT NULL AND upload_seq IS NOT NULL AND upload_seq > 0)
      );
  END IF;
END
$$;
