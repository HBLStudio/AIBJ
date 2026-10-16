ALTER TABLE quotes
  ADD COLUMN IF NOT EXISTS review_submitted_at timestamptz;

UPDATE quotes q
SET review_submitted_at = latest.submitted_at
FROM (
  SELECT a.entity_id, MAX(a.created_at) AS submitted_at
  FROM audit_logs a
  WHERE a.entity_type = 'quote' AND a.action = 'quote.submit_review'
  GROUP BY a.entity_id
) latest
WHERE q.id = latest.entity_id
  AND q.review_submitted_at IS NULL;

UPDATE quotes
SET review_submitted_at = created_at
WHERE review_submitted_at IS NULL
  AND deleted_at IS NULL
  AND status IN ('quote_review', 'approved', 'returned');

CREATE INDEX IF NOT EXISTS quotes_review_submitted_at_idx
  ON quotes (review_submitted_at DESC NULLS LAST, created_at DESC, id DESC)
  WHERE deleted_at IS NULL;
