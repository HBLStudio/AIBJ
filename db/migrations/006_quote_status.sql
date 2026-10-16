UPDATE quotes
SET status = 'business_confirmation'
WHERE status = 'draft';

ALTER TABLE quotes
  ALTER COLUMN status SET DEFAULT 'business_confirmation',
  ADD CONSTRAINT quotes_status_check
    CHECK (status IN ('business_confirmation', 'quote_review', 'approved', 'returned'));
